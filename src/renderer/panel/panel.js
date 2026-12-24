const api = window.api;
const el = id => document.getElementById(id);
const inputs = document.querySelectorAll('[data-path]');
let history = {};
let training = false;

function dateKey(date) {
  return date.toLocaleDateString('sv-SE');
}

function renderRecords() {
  const date = new Date();
  const today = history[dateKey(date)];
  const total = Object.values(history).reduce((sum, day) => sum + day.seconds, 0);
  const hasActivity = day => day && day.active + day.training > 0;
  if (!hasActivity(today)) date.setDate(date.getDate() - 1);
  let streak = 0;
  while (hasActivity(history[dateKey(date)])) {
    streak++;
    date.setDate(date.getDate() - 1);
  }
  el('reminders').textContent = (today?.reminders ?? 0) + ' 次';
  el('completed').textContent = ((today?.active ?? 0) + (today?.training ?? 0)) + ' 次';
  el('total-time').textContent = Math.floor(total / 60) + ' 分钟';
  el('streak').textContent = streak + ' 天';
}

function renderConfig(cfg) {
  for (const input of inputs) {
    const [section, key] = input.dataset.path.split('.');
    if (input.type === 'checkbox') input.checked = cfg[section][key];
    else input.value = cfg[section][key];
  }
  history = cfg.activity;
  renderRecords();
}

function renderActivity(activity) {
  el('activity-status').textContent = activity.muted ? '免打扰已开启'
    : activity.away ? '离开期间暂停提醒'
    : activity.due ? '到活动时间啦'
    : Math.ceil(activity.remainingMs / 60_000) + ' 分钟后提醒';
}

function setTraining(active) {
  training = active;
  el('btn-rhythm').textContent = active ? '结束本轮训练' : '开始 1 分钟训练';
}

for (const input of inputs) {
  input.addEventListener('change', async () => {
    const [section, key] = input.dataset.path.split('.');
    const value = input.type === 'checkbox' ? input.checked : input.value;
    renderConfig(await api.invoke('config:patch', { [section]: { [key]: value } }));
  });
}

el('btn-rhythm').addEventListener('click', () => api.invoke(training ? 'rhythm:stop' : 'rhythm:start'));
el('btn-hide').addEventListener('click', () => window.close());
for (const button of document.querySelectorAll('[data-guide]')) {
  button.addEventListener('click', () => api.invoke('ui:guide', button.dataset.guide));
}

const state = await api.getState();
const follow = document.querySelector('option[value="bgm-sync"]');
follow.disabled = !state.audioAvailable;
follow.textContent = state.audioAvailable ? '跟随' + api.musicSource : '需 macOS 14.2 或以上';
renderConfig(state.config);
renderActivity(state.activity);
setTraining(state.rhythmActive);
api.on('config:update', renderConfig);
api.on('activity:update', activity => {
  renderActivity(activity);
  if (dateKey(new Date()) !== displayedDate) {
    displayedDate = dateKey(new Date());
    renderRecords();
  }
});
let displayedDate = dateKey(new Date());
api.on('rhythm:start', () => setTraining(true));
api.on('rhythm:stop', () => setTraining(false));
