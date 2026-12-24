import { RhythmEngine } from '../shared/rhythm.js';
import { patterns } from '../shared/patterns.js';
import { RhythmBoard } from '../shared/board.js';
import { playChime } from '../shared/audio.js';

const api = window.api;
const el = (id) => document.getElementById(id);
const state = { config: null, activity: null, petMode: 'compact', rhythmActive: false, rhythmPhase: 'lift', bgmStatus: null };
let pidun;
let engine = null, board = null;
let bubbleTimer, toastTimer;
let dragging = false, moved = 0;

function formatMMSS(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

function setCatState(name) {
  window.PuddingCat?.setState(name);
}

function applyMode(mode) {
  state.petMode = mode;
  document.body.classList.remove('mode-compact', 'mode-invite', 'mode-rhythm', 'mode-mini');
  document.body.classList.add('mode-' + (mode || 'compact'));
  el('pet-wrap').classList.toggle('hidden', mode !== 'compact');
  el('invite-card').classList.toggle('hidden', mode !== 'invite');
  el('rhythm-card').classList.toggle('hidden', mode !== 'rhythm' && mode !== 'mini');
  el('ctx-menu').classList.add('hidden');
  pidun?.mount(mode === 'mini' ? 'rhythm' : mode);
  el('btn-rhythm-mini').textContent = mode === 'mini' ? '展开' : '迷你';
  el('btn-rhythm-mini').setAttribute('aria-pressed', String(mode === 'mini'));
  updatePetState();
}

function updatePetState() {
  const body = document.body;
  body.classList.remove('state-idle', 'state-work', 'state-break', 'state-nudge', 'state-invite', 'state-lift', 'state-relax', 'escalated');
  if (state.rhythmActive) {
    body.classList.add(state.rhythmPhase === 'lift' ? 'state-lift' : 'state-relax');
    setCatState(state.rhythmPhase === 'lift' ? 'happy' : 'listen');
  } else {
    setCatState(state.petMode === 'invite' ? 'waiting' : 'idle');
  }
}

function renderActivity(activity) {
  state.activity = activity;
  const badge = el('activity-badge');
  const visible = !activity.away && !activity.muted;
  el('activity-footer').classList.toggle('hidden', !visible);
  el('activity-track').setAttribute('aria-valuenow', String(Math.round(activity.progress * 100)));
  el('activity-fill').style.transform = 'scaleX(' + activity.progress + ')';
  badge.textContent = activity.due ? '待活动' : formatMMSS(activity.remainingMs);
  badge.classList.toggle('hidden', activity.remainingMs > 5 * 60_000);
}

function renderConfig(cfg) {
  state.config = cfg;
  el('invite-source').value = cfg.rhythm.audioMode;
  el('cat-host').style.transform = 'translateY(-8px) scale(' + cfg.pet.scale / 100 + ')';
}

function showBubble(text) {
  const b = el('bubble');
  if (!text) { b.classList.add('hidden'); return; }
  b.textContent = text;
  b.classList.remove('hidden');
}

function showToast(text) {
  const t = el('toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3200);
}

function showInvite(playful) {
  const { sound, volume } = state.config.reminder;
  if (sound) playChime('nudge', volume);
  el('invite-hint').textContent = playful ? '该提臀啦，双击我带你练' : '双击屁墩开始提臀';
}

function startRhythm(payload) {
  if (engine) engine.stop();
  state.rhythmActive = true;
  showBubble(null);
  applyMode('rhythm');
  const cfg = payload?.config || state.config?.rhythm || { bpm: 108, durationSeconds: 60, audioMode: 'internal', sound: true, volume: 0.7 };
  board = new RhythmBoard(el('rhythm-board'));
  const pattern = payload?.pattern || patterns[0];
  el('pattern-name').textContent = pattern.name;
  el('btn-rhythm-pause').textContent = '暂停';
  let lastSegment, lastSecond, lastSource;
  engine = new RhythmEngine({
    config: cfg, pattern,
    presenter: true,
    startedAt: payload?.startedAt || Date.now(),
    bgmStatus: state.bgmStatus,
    onFrame: (frame) => {
      if (board.chart !== frame.chart) board.setChart(frame.chart);
      if (frame.newBeat) board.onBeat(frame.beat);
      const source = cfg.audioMode !== 'bgm-sync' ? '' : frame.bgmLocked ? api.musicSource : '内置节拍';
      if (source !== lastSource || lastSegment !== frame.segment) {
        el('rhythm-bpm').textContent = (source ? source + ' · ' : '') + frame.bpm + ' BPM';
        lastSource = source;
      }
      if (lastSegment !== frame.segment) {
        lastSegment = frame.segment;
        el('rhythm-action').textContent = frame.segment.label;
        el('rhythm-hint').textContent = frame.segment.hint;
        const total = cfg.audioMode === 'bgm-sync' ? '' : ' / ' + frame.chart.notes.length;
        el('rhythm-count').textContent = '第 ' + frame.segment.cycle + total + ' 次';
        el('rhythm-card').classList.toggle('is-lift', frame.segment.phase === 'lift');
        el('rhythm-card').classList.toggle('is-relax', frame.segment.phase === 'relax');
        state.rhythmPhase = frame.segment.phase;
        updatePetState();
      }
      const second = Math.ceil(frame.remaining);
      if (second !== lastSecond) {
        el('rhythm-remain').textContent = second + 's';
        lastSecond = second;
      }
      el('rhythm-progress').style.transform = 'scaleX(' + frame.progress + ')';
      pidun?.follow(frame);
      board.render(frame.elapsed);
    },
    onComplete: () => api.invoke('rhythm:complete')
  });
  engine.start();
}

function stopRhythm() {
  engine?.stop();
  engine = null;
  board?.destroy();
  board = null;
  state.rhythmActive = false;
  el('rhythm-card').classList.remove('is-lift', 'is-relax');
  applyMode('compact');
}

async function init() {
  const s = await api.getState();
  if (!s.audioAvailable) el('invite-source').querySelector('[value="bgm-sync"]').disabled = true;
  renderConfig(s.config);
  renderActivity(s.activity);
  state.bgmStatus = s.bgm;
  import('./pidun.js').then(m => m.loadPidun()).then(pet => {
    pet.mount(state.petMode === 'mini' ? 'rhythm' : state.petMode);
    pidun = pet;
  }).catch(error => {
    console.error('屁墩加载失败，使用备用桌宠', error);
    window.PuddingCat.create(el('cat-host'), { eyeTracking: true, hover: true });
    window.PuddingCat.create(el('invite-cat'));
  });
  applyMode(s.petMode);
  if (s.rhythmActive) startRhythm({ config: s.rhythmConfig, startedAt: s.startedAt, pattern: s.pattern });
  else if (s.firstRun && s.petMode === 'compact') {
    showBubble('我会自动提醒你活动');
    bubbleTimer = setTimeout(() => showBubble(null), 4000);
  }

  api.on('config:update', renderConfig);
  api.on('activity:update', renderActivity);
  api.on('pet:state', payload => {
    applyMode(payload.mode);
    if (payload.cue) showInvite(payload.playful);
  });
  api.on('pet:toast', text => { pidun?.poke(); showToast(text); });
  api.on('rhythm:start', (payload) => startRhythm(payload));
  api.on('rhythm:stop', stopRhythm);
  api.on('bgm:status', (status) => {
    state.bgmStatus = status;
    engine?.updateBgm(status);
  });
}

const petWrap = el('pet-wrap');
petWrap.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || state.petMode !== 'compact') return;
  dragging = true; moved = 0;
  api.send('pet:drag-start');
  petWrap.setPointerCapture(e.pointerId);
});
window.addEventListener('pointermove', () => { if (dragging) { moved += 4; api.send('pet:drag-move'); } });
window.addEventListener('pointerup', () => {
  if (!dragging) return;
  dragging = false;
  api.send('pet:drag-end');
  if (moved <= 4) {
    pidun?.poke();
    window.PuddingCat?.all().forEach((cat) => cat.poke('idle'));
    showBubble(state.activity?.due && !state.activity.away && !state.activity.muted
      ? '双击我开始提臀' : '双击我打开设置');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => showBubble(null), 1800);
  }
});
petWrap.addEventListener('dblclick', () => api.invoke('pet:activate'));
petWrap.addEventListener('contextmenu', (e) => { e.preventDefault(); el('ctx-menu').classList.toggle('hidden'); });
el('ctx-menu').addEventListener('click', (e) => {
  const act = e.target.dataset.act;
  if (!act) return;
  el('ctx-menu').classList.add('hidden');
  api.invoke(act);
});
window.addEventListener('click', (e) => {
  if (!e.target.closest('#ctx-menu') && !e.target.closest('#pet-wrap')) el('ctx-menu').classList.add('hidden');
});

el('invite-cat').addEventListener('dblclick', () => api.invoke('pet:activate'));
el('invite-cat').addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    api.invoke('pet:activate');
  }
});
el('invite-source').querySelector('option[value="bgm-sync"]').textContent = '跟随' + api.musicSource;
el('invite-source').addEventListener('change', event => {
  api.invoke('config:patch', { rhythm: { audioMode: event.target.value } });
});
el('btn-invite-active').addEventListener('click', () => api.invoke('reminder:active'));
el('btn-invite-dismiss').addEventListener('click', () => api.invoke('reminder:snooze'));
el('btn-rhythm-mini').addEventListener('click', () => api.invoke('rhythm:toggleMini'));
el('btn-rhythm-stop').addEventListener('click', () => api.invoke('rhythm:stop'));
el('btn-rhythm-pause').addEventListener('click', () => {
  if (!engine) return;
  if (engine.paused) { engine.resume(); el('btn-rhythm-pause').textContent = '暂停'; }
  else { engine.pause(); el('btn-rhythm-pause').textContent = '继续'; }
  api.invoke('rhythm:paused', engine.paused);
});
init();
