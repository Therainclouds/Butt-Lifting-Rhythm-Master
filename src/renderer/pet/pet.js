import { RhythmEngine } from '../shared/rhythm.js';
import { patterns } from '../shared/patterns.js';
import { RhythmBoard } from '../shared/board.js';
import { playChime, speak } from '../shared/audio.js';

const api = window.api;
const el = (id) => document.getElementById(id);
const state = { config: null, timer: null, petMode: 'compact', rhythmActive: false, rhythmPhase: 'lift', cue: null, bgmStatus: null };
let pidun;
let engine = null, board = null;
let cueTimer = null, toastTimer = null;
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
  document.body.classList.remove('mode-compact', 'mode-invite', 'mode-rhythm');
  document.body.classList.add('mode-' + (mode || 'compact'));
  el('pet-wrap').classList.toggle('hidden', mode !== 'compact');
  el('invite-card').classList.toggle('hidden', mode !== 'invite');
  el('rhythm-card').classList.toggle('hidden', mode !== 'rhythm');
  el('ctx-menu').classList.add('hidden');
  pidun?.mount(mode);
  updatePetState();
}

function updatePetState() {
  const body = document.body;
  body.classList.remove('state-idle', 'state-work', 'state-break', 'state-nudge', 'state-invite', 'state-lift', 'state-relax', 'escalated');
  if (state.rhythmActive) {
    body.classList.add(state.rhythmPhase === 'lift' ? 'state-lift' : 'state-relax');
    setCatState(state.rhythmPhase === 'lift' ? 'happy' : 'listen');
  } else if (state.cue) {
    body.classList.add('state-invite');
    if (state.cue.escalated) body.classList.add('escalated');
    setCatState('waiting');
  } else if (state.timer?.running) {
    body.classList.add(state.timer.phase === 'work' ? 'state-work' : 'state-break');
    setCatState(state.timer.phase === 'work' ? 'work' : 'idle');
  } else {
    body.classList.add('state-idle');
    setCatState('idle');
  }
  if (state.timer) el('timer-badge').textContent = formatMMSS(state.timer.remainingMs);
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

function handleCue(cue) {
  state.cue = cue;
  const cfg = state.config?.reminder || {};
  if (cfg.sound) playChime(cue.kind === 'workEnd' ? 'workEnd' : cue.kind === 'breakEnd' ? 'breakEnd' : 'nudge', cfg.volume);
  if (cfg.voice && (cue.kind === 'nudge' || cue.kind === 'workEnd')) {
    speak('久坐很久了，该提臀了', true);
  }
  if (cue.kind === 'nudge' || cue.kind === 'workEnd') {
    el('invite-title').textContent = '久坐很久了，该提臀了';
    el('btn-invite-dismiss').textContent = '稍后';
    showBubble(null);
    updatePetState();
  } else {
    showBubble(cue.kind === 'breakEnd' ? '坐回节奏啦' : '欢迎回来');
    updatePetState();
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => { state.cue = null; showBubble(null); updatePetState(); }, 8000);
  }
}

function handleEscalate(cue) {
  state.cue = { ...cue, escalated: true };
  if (state.config?.reminder.sound) playChime('escalate', state.config.reminder.volume);
  pidun?.poke();
  window.PuddingCat?.all().forEach((cat) => cat.poke('waiting'));
  updatePetState();
}

function startRhythm(payload) {
  if (engine) engine.stop();
  state.rhythmActive = true;
  state.cue = null;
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
  state.config = s.config;
  state.timer = s.timer;
  state.bgmStatus = s.bgm;
  import('./pidun.js').then(m => m.loadPidun()).then(pet => {
    pet.mount(state.petMode);
    pidun = pet;
  }).catch(error => {
    console.error('屁墩加载失败，使用备用桌宠', error);
    window.PuddingCat.create(el('cat-host'), { eyeTracking: true, hover: true });
    window.PuddingCat.create(el('invite-cat'));
  });
  applyMode(s.petMode);
  if (s.rhythmActive) startRhythm({ config: s.config.rhythm, startedAt: s.startedAt, pattern: s.pattern });

  api.on('app:state', (next) => { state.config = next.config; state.timer = next.timer; applyMode(next.petMode); });
  api.on('config:update', (cfg) => { state.config = cfg; });
  api.on('timer:update', (snapshot) => { state.timer = snapshot; updatePetState(); });
  api.on('timer:state', (snapshot) => { state.timer = snapshot; updatePetState(); });
  api.on('reminder:cue', handleCue);
  api.on('reminder:escalate', handleEscalate);
  api.on('reminder:dismiss', () => { state.cue = null; clearTimeout(cueTimer); showBubble(null); updatePetState(); });
  api.on('reminder:suppressed', () => {});
  api.on('pet:state', (payload) => { if (payload.cue) handleCue(payload.cue); if (!state.rhythmActive) applyMode(payload.mode); });
  api.on('pet:toast', showToast);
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
    showBubble('双击我打开面板');
    setTimeout(() => { if (!state.cue) showBubble(null); }, 1800);
  }
});
petWrap.addEventListener('dblclick', () => api.send('pet:openPanel'));
petWrap.addEventListener('contextmenu', (e) => { e.preventDefault(); el('ctx-menu').classList.toggle('hidden'); });
el('ctx-menu').addEventListener('click', (e) => {
  const act = e.target.dataset.act;
  if (!act) return;
  el('ctx-menu').classList.add('hidden');
  if (act === 'pet:openPanel') api.send('pet:openPanel'); else api.invoke(act);
});
window.addEventListener('click', (e) => {
  if (!e.target.closest('#ctx-menu') && !e.target.closest('#pet-wrap')) el('ctx-menu').classList.add('hidden');
});

el('btn-invite-start').addEventListener('click', () => api.invoke('rhythm:start', { reason: 'invite' }));
el('btn-invite-dismiss').addEventListener('click', () => api.invoke('reminder:snooze', { kind: state.cue?.kind || 'workEnd', minutes: 5 }));
el('btn-rhythm-stop').addEventListener('click', () => api.invoke('rhythm:stop'));
el('btn-rhythm-pause').addEventListener('click', () => {
  if (!engine) return;
  if (engine.paused) { engine.resume(); el('btn-rhythm-pause').textContent = '暂停'; }
  else { engine.pause(); el('btn-rhythm-pause').textContent = '继续'; }
});
init();
