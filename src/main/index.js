import { pickPattern } from '../renderer/shared/patterns.js';
import { app, BrowserWindow, Notification, globalShortcut, ipcMain, powerMonitor, screen } from 'electron';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigStore } from './config.js';
import { PomodoroTimer, PHASES } from './timer.js';
import { ReminderPolicy } from './reminders.js';
import { Worker } from 'node:worker_threads';
import { createTray, formatMMSS } from './tray.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = join(ROOT, 'assets');
const PAGES = join(ROOT, 'src', 'renderer');
const PRELOAD = join(ROOT, 'src', 'preload', 'preload.cjs');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
// 允许无用户手势时播放提示音与节拍音
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let config, timer, policy, trayController;
let petWindow = null, panelWindow = null;
let rhythmActive = false;
let pattern, startedAt;
let bgmWorker = null, bgmStatus = null;
let petMode = 'compact';
let dragState = null;
let pausedBySuspend = false;
const PET_SIZES = {
  compact: { width: 160, height: 174 },
  invite: { width: 286, height: 174 },
  rhythm: { width: 300, height: 540 }
};

const isDev = process.argv.includes('--dev');
const isSmoke = process.argv.includes('--smoke');
if (isSmoke) {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('did-fail-load', (_ev, code, desc, url) => console.error('[smoke] did-fail-load', code, desc, url));
    contents.on('render-process-gone', (_ev, details) => console.error('[smoke] render-process-gone', details.reason));
  });
}

app.whenReady().then(() => {
  const configPath = join(app.getPath('userData'), 'config.json');
  const firstRun = !existsSync(configPath);
  config = new ConfigStore(configPath);
  timer = new PomodoroTimer(config.get());
  policy = new ReminderPolicy(config.get());

  app.setAppUserModelId('com.buttlifting.rhythmmaster');
  app.setLoginItemSettings({ openAtLogin: config.get().reminder.openAtLogin });

  createPetWindow();
  createPanelWindow(firstRun);
  syncBgmMode();
  trayController = createTray({
    iconPath: join(ASSETS, 'icon.png'),
    getState: () => ({ timer: timer.snapshot(), config: config.get(), rhythmActive }),
    onAction: handleAction
  });
  trayController.refresh();
  registerShortcuts();
  wireCoreEvents();
  registerIpc();

  powerMonitor.on('suspend', () => {
    if (timer.running) { timer.pause(); pausedBySuspend = true; }
  });
  powerMonitor.on('resume', () => {
    // 休眠期间冻结计时，唤醒后按剩余时间无缝续跑；若未收到 suspend 事件，由 tick 的 sleepCatchUp 收敛
    if (pausedBySuspend) { pausedBySuspend = false; timer.start(); }
    else if (timer.running) timer.tick();
  });
  app.on('second-instance', () => openPanel());

  if (isSmoke) {
    setTimeout(async () => {
      try {
        const petClass = await petWindow.webContents.executeJavaScript('document.body.className');
        const panelTime = await panelWindow.webContents.executeJavaScript('document.getElementById("time-display").textContent');
        const modelReady = await petWindow.webContents.executeJavaScript('!!document.querySelector("#cat-host canvas")');
        const ok = modelReady && petClass.includes('mode-compact') && panelTime === '25:00';
        console.log(ok ? 'SMOKE_OK' : 'SMOKE_FAIL', JSON.stringify({ petClass, panelTime, modelReady }));
        app.isQuitting = true;
        app.exit(ok ? 0 : 1);
      } catch (err) {
        console.error('[smoke]', err.message);
        app.exit(1);
      }
    }, 2500);
  }
});

app.on('window-all-closed', (e) => e.preventDefault());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  timer.dispose();
  policy.dispose();
  bgmWorker?.postMessage('stop');
});

function createPetWindow() {
  const cfg = config.get();
  const size = PET_SIZES.compact;
  const display = screen.getPrimaryDisplay().workArea;
  const x = cfg.pet.x ?? (display.x + display.width - size.width - 20);
  const y = cfg.pet.y ?? (display.y + display.height - size.height - 20);

  petWindow = new BrowserWindow({
    x, y,
    width: size.width, height: size.height,
    minWidth: size.width, minHeight: size.height,
    frame: false, transparent: true, resizable: false,
    hasShadow: false, skipTaskbar: true, alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  petWindow.setAlwaysOnTop(true, 'floating');
  petWindow.loadFile(join(PAGES, 'pet', 'pet.html'));
  petWindow.setIgnoreMouseEvents(cfg.reminder.clickThrough, { forward: true });
  petWindow.on('closed', () => { petWindow = null; });
  if (isDev) petWindow.webContents.openDevTools({ mode: 'detach' });
}

function createPanelWindow(show) {
  panelWindow = new BrowserWindow({
    width: 400, height: 590, useContentSize: true, minWidth: 358, minHeight: 530,
    title: '提臀大师', icon: join(ASSETS, 'icon.png'),
    backgroundColor: '#fff8ef', show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  panelWindow.loadFile(join(PAGES, 'panel', 'panel.html'));
  panelWindow.once('ready-to-show', () => { if (show) panelWindow.show(); });
  panelWindow.on('close', (e) => {
    if (!app.isQuitting) { e.preventDefault(); panelWindow.hide(); }
  });
  panelWindow.on('closed', () => { panelWindow = null; });
  if (isDev) panelWindow.webContents.openDevTools({ mode: 'detach' });
}

function syncBgmMode() {
  const want = rhythmActive && config.get().rhythm.audioMode === 'bgm-sync';
  if (want && !bgmWorker) {
    const worker = new Worker(new URL('./audio-worker.js', import.meta.url));
    bgmWorker = worker;
    worker.on('message', status => {
      if (worker !== bgmWorker) return;
      bgmStatus = status;
      petWindow?.webContents.send('bgm:status', status);
    });
    worker.on('error', error => {
      console.error('音频采集失败', error);
      if (worker !== bgmWorker) return;
      bgmWorker = null;
      bgmStatus = { supported: false, playing: false };
      broadcast('bgm:status', bgmStatus);
    });
  } else if (!want && bgmWorker) {
    bgmWorker.postMessage('stop');
    bgmWorker = null;
    bgmStatus = null;
    broadcast('bgm:status', { supported: true, playing: false, bpm: config.get().rhythm.bpm, source: 'internal' });
  }
}

function broadcast(channel, payload) {
  for (const win of [petWindow, panelWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function sendState() {
  const state = {
    config: config.get(),
    timer: timer.snapshot(),
    rhythmActive,
    petMode
  };
  broadcast('app:state', state);
  trayController?.refresh();
}

function setPetMode(mode, payload = {}) {
  petMode = mode;
  const size = PET_SIZES[mode] || PET_SIZES.compact;
  if (petWindow && !petWindow.isDestroyed()) {
    const [x, y] = petWindow.getPosition();
    const [w, h] = petWindow.getSize();
    const area = screen.getDisplayMatching({ x, y, width: w, height: h }).workArea;
    // 以右下角为锚点扩展/收缩，避免窗口遮挡屏幕中央
    const right = Math.min(area.x + area.width, x + w);
    const bottom = Math.min(area.y + area.height, y + h);
    const nx = Math.max(area.x, right - size.width);
    const ny = Math.max(area.y, bottom - size.height);
    petWindow.setBounds({ x: nx, y: ny, width: size.width, height: size.height }, true);
    // 扩展卡片需要可点击，临时解除鼠标穿透；回到紧凑态再恢复用户设定
    petWindow.setIgnoreMouseEvents(mode === 'compact' && config.get().reminder.clickThrough, { forward: true });
    petWindow.webContents.send('pet:state', { mode, ...payload });
  }
  broadcast('timer:state', { ...timer.snapshot(), petMode });
}

function showNotification(title, body) {
  if (Notification.isSupported()) {
    new Notification({ title, body, silent: true, icon: join(ASSETS, 'icon.png') }).show();
  } else {
    trayController?.tray.displayBalloon?.({ title, content: body });
  }
}

function wireCoreEvents() {
  const pushTick = (snapshot) => broadcast('timer:update', snapshot);
  timer.on('tick', pushTick);
  timer.on('state', (snapshot) => {
    pushTick(snapshot);
    trayController?.refresh();
  });
  timer.on('phaseChange', (evt) => {
    if (evt.completed && evt.from === PHASES.WORK) config.addStats({ completedWorkSessions: 1 });
    if (evt.afterSleep) {
      policy.trigger('sleepCatchUp', evt);
    } else if (evt.from === PHASES.WORK) {
      policy.trigger('workEnd', evt);
    } else if (!evt.manual) {
      policy.trigger('breakEnd', evt);
    }
    broadcast('timer:phaseChange', evt);
    sendState();
  });
  timer.on('nudge', (evt) => {
    config.addStats({ nudges: 1 });
    policy.trigger('nudge', evt);
  });
  timer.on('sleepCatchUp', () => {});

  policy.on('cue', (cue) => {
    broadcast('reminder:cue', cue);
    const texts = {
      nudge: ['久坐很久了，该提臀了', '不用起身：坐着夹紧臀部 10 秒，跟着节拍呼吸'],
      workEnd: ['久坐很久了，该提臀了', '点一下，跟着做 1 分钟提臀 / 放松'],
      breakEnd: ['休息结束', '坐回节奏，下一轮专注开始'],
      sleepCatchUp: ['欢迎回来', '休眠期间计时已收敛，请确认是否继续']
    };
    const [title, body] = texts[cue.kind] || ['提臀提醒', '起来活动一下'];
    if (cue.level === 'high' || cue.kind === 'nudge') showNotification(title, body);
    if (cue.kind === 'workEnd' && config.get().reminder.autoStartRhythmOnWorkEnd) startRhythm('auto');
    else if (cue.kind === 'workEnd' || cue.kind === 'nudge') setPetMode('invite', { cue });
    else setPetMode('compact', { cue });
  });
  policy.on('escalate', (cue) => broadcast('reminder:escalate', cue));
  policy.on('dismiss', () => {
    broadcast('reminder:dismiss');
    if (!rhythmActive && petMode === 'invite') setPetMode('compact');
  });
  config.on('change', (cfg) => {
    timer.updateConfig(cfg);
    policy.updateConfig(cfg);
    app.setLoginItemSettings({ openAtLogin: cfg.reminder.openAtLogin });
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.setIgnoreMouseEvents(cfg.reminder.clickThrough, { forward: true });
    }
    broadcast('config:update', cfg);
    syncBgmMode();
    trayController?.refresh();
  });
}

function startRhythm(reason = 'manual') {
  if (rhythmActive) return;
  rhythmActive = true;
  syncBgmMode();
  pattern = pickPattern(pattern);
  startedAt = Date.now();
  policy.acknowledge();
  setPetMode('rhythm', { reason, config: config.get().rhythm });
  broadcast('rhythm:start', { reason, config: config.get().rhythm, pattern, startedAt });
  trayController?.refresh();
}

function stopRhythm() {
  if (!rhythmActive) return;
  rhythmActive = false;
  syncBgmMode();
  broadcast('rhythm:stop');
  setPetMode('compact');
  trayController?.refresh();
}

function registerShortcuts() {
  globalShortcut.register('CommandOrControl+Alt+B', openPanel);
  globalShortcut.register('CommandOrControl+Alt+P', () => handleAction('ui:toggleClickThrough'));
  globalShortcut.register('CommandOrControl+Alt+M', () => handleAction('reminder:toggleDnd'));
  globalShortcut.register('CommandOrControl+Alt+R', () => startRhythm('shortcut'));
}

function openPanel() {
  if (!panelWindow) return;
  if (panelWindow.isMinimized()) panelWindow.restore();
  panelWindow.show();
}

function handleAction(action, payload) {
  switch (action) {
    case 'timer:toggle': timer.toggle(); break;
    case 'timer:start': timer.start(); break;
    case 'timer:pause': timer.pause(); break;
    case 'timer:skip': timer.skip(); break;
    case 'timer:reset': timer.reset(); break;
    case 'timer:switchPhase': timer.switchPhase(payload); break;
    case 'rhythm:start': startRhythm(payload?.reason || 'manual'); break;
    case 'rhythm:stop': stopRhythm(); break;
    case 'ui:openPanel': openPanel(); break;
    case 'ui:toggleClickThrough':
      config.patch({ reminder: { clickThrough: !config.get().reminder.clickThrough } });
      broadcast('pet:toast', config.get().reminder.clickThrough ? '已开启鼠标穿透（Ctrl+Alt+P 恢复）' : '已恢复宠物交互');
      break;
    case 'reminder:toggleDnd':
      config.patch({ reminder: { dnd: !config.get().reminder.dnd } });
      break;
    case 'reminder:dismiss': policy.acknowledge(); break;
    case 'reminder:snooze': policy.snooze(payload?.kind || 'workEnd', payload?.minutes || 5); break;
    case 'reminder:test': policy.trigger('nudge', { test: true }); break;
    case 'config:toggleLogin':
      config.patch({ reminder: { openAtLogin: !config.get().reminder.openAtLogin } });
      break;
    case 'app:quit':
      app.isQuitting = true;
      app.quit();
      break;
  }
}

function registerIpc() {
  ipcMain.handle('app:getState', () => ({
    config: config.get(),
    timer: timer.snapshot(),
    rhythmActive, pattern, startedAt,
    petMode,
    bgm: bgmStatus || { supported: true, playing: false, bpm: config.get().rhythm.bpm, source: 'internal' },
    trayTooltip: `提臀大师 · ${formatMMSS(timer.snapshot().remainingMs)}`
  }));
  ipcMain.handle('config:patch', (_e, partial) => config.patch(partial));
  for (const action of [
    'timer:toggle', 'timer:start', 'timer:pause', 'timer:skip', 'timer:reset', 'timer:switchPhase',
    'rhythm:start', 'rhythm:stop', 'ui:openPanel', 'ui:toggleClickThrough', 'reminder:toggleDnd',
    'reminder:dismiss', 'reminder:snooze', 'reminder:test', 'config:toggleLogin', 'app:quit'
  ]) {
    ipcMain.handle(action, (_e, payload) => {
      handleAction(action, payload);
      return true;
    });
  }
  ipcMain.handle('rhythm:complete', () => {
    if (!rhythmActive) return false;
    config.addStats({ rhythmSessions: 1, exerciseSeconds: 60 });
    stopRhythm();
    policy.acknowledge();
    broadcast('pet:toast', '完成 1 分钟提臀节奏，臀部已充电！');
    return true;
  });

  ipcMain.on('pet:drag-start', () => {
    if (!petWindow || petWindow.isDestroyed() || config.get().reminder.clickThrough) return;
    dragState = {
      cursor: screen.getCursorScreenPoint(),
      origin: petWindow.getPosition()
    };
  });
  ipcMain.on('pet:drag-move', () => {
    if (!dragState || !petWindow || petWindow.isDestroyed()) return;
    const cur = screen.getCursorScreenPoint();
    const area = screen.getDisplayMatching({ x: cur.x, y: cur.y, width: 1, height: 1 }).workArea;
    const [w, h] = petWindow.getSize();
    const x = Math.min(Math.max(area.x, dragState.origin[0] + cur.x - dragState.cursor.x), area.x + area.width - w);
    const y = Math.min(Math.max(area.y, dragState.origin[1] + cur.y - dragState.cursor.y), area.y + area.height - h);
    petWindow.setPosition(Math.round(x), Math.round(y));
  });
  ipcMain.on('pet:drag-end', () => {
    if (!dragState) return;
    dragState = null;
    if (petWindow && !petWindow.isDestroyed()) {
      const [x, y] = petWindow.getPosition();
      config.patch({ pet: { x, y } });
    }
  });
  ipcMain.on('pet:openPanel', () => openPanel());
}
