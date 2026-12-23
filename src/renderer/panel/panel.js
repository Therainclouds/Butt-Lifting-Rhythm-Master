const api = window.api;
const el = (id) => document.getElementById(id);
const CIRC = 2 * Math.PI * 70;
const state = { config: null, rhythmActive: false };

function formatMMSS(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

function setValueLabel(path, value) {
  const key = path.split('.')[1];
  const node = el('val-' + key);
  if (!node) return;
  node.textContent = path === 'reminder.volume' || path === 'rhythm.volume'
    ? Math.round(value * 100) + '%'
    : (path === 'timer.workMinutes' ? value + ' 分钟' : value + ' BPM');
}

function renderRhythmButton() {
  el('btn-rhythm').textContent = state.rhythmActive ? '■  结束本轮节奏' : '▶  随机提臀节奏 · 1 分钟';
  el('btn-rhythm').classList.toggle('active', state.rhythmActive);
}

function syncForm(cfg) {
  document.querySelectorAll('[data-path]').forEach((input) => {
    const [section, key] = input.dataset.path.split('.');
    const value = cfg[section]?.[key];
    if (value === undefined) return;
    if (input.type === 'checkbox') input.checked = Boolean(value);
    else input.value = value;
    setValueLabel(input.dataset.path, value);
  });
  el('foot-stats').textContent = '今日完成 ' + cfg.stats.rhythmSessions + ' 次';
  renderRhythmButton();
}

function renderTimer(t) {
  el('time-display').textContent = formatMMSS(t.remainingMs);
  el('ring-progress').style.strokeDashoffset = (CIRC * Math.min(1, Math.max(0, t.progress))).toFixed(2);
  el('phase-caption').textContent = t.running
    ? (t.phase === 'work' ? '专注中 · 久坐记得提臀' : '休息中')
    : (t.phase === 'work' ? '准备开始专注' : '休息待开始');
  el('btn-toggle').textContent = t.running ? '暂停' : (t.phase === 'work' ? '开始专注' : '开始休息');
}

async function init() {
  document.querySelector('option[value="bgm-sync"]').textContent = '跟随' + api.musicSource;
  const s = await api.getState();
  state.config = s.config;
  state.rhythmActive = s.rhythmActive;
  syncForm(s.config);
  renderTimer(s.timer);

  api.on('app:state', (next) => {
    state.config = next.config;
    state.rhythmActive = next.rhythmActive;
    syncForm(next.config);
    renderTimer(next.timer);
  });
  api.on('config:update', (cfg) => { state.config = cfg; syncForm(cfg); });
  api.on('timer:update', renderTimer);
  api.on('timer:state', renderTimer);
  api.on('timer:phaseChange', () => api.invoke('app:getState').then((next) => {
    state.config = next.config;
    syncForm(next.config);
    renderStatsOnly(next.config.stats);
  }));
  api.on('rhythm:start', () => { state.rhythmActive = true; renderRhythmButton(); });
  api.on('rhythm:stop', () => { state.rhythmActive = false; renderRhythmButton(); });
}

function renderStatsOnly(stats) {
  el('foot-stats').textContent = '今日完成 ' + stats.rhythmSessions + ' 次';
}

document.querySelectorAll('[data-path]').forEach((input) => {
  const handler = async () => {
    const [section, key] = input.dataset.path.split('.');
    const value = input.type === 'checkbox' ? input.checked
      : (input.type === 'range' ? Number(input.value) : input.value);
    setValueLabel(input.dataset.path, value);
    await api.invoke('config:patch', { [section]: { [key]: value } });
  };
  input.addEventListener(input.type === 'range' ? 'input' : 'change', handler);
});

el('btn-toggle').addEventListener('click', () => api.invoke('timer:toggle'));
el('btn-skip').addEventListener('click', () => api.invoke('timer:skip'));
el('btn-rhythm').addEventListener('click', () => api.invoke(state.rhythmActive ? 'rhythm:stop' : 'rhythm:start', { reason: 'manual' }));
el('btn-hide').addEventListener('click', () => window.close());
init();
