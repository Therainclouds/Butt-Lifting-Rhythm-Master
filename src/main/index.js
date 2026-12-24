import { pickPattern } from '../renderer/shared/patterns.js';
import { app, BrowserWindow, globalShortcut, ipcMain, powerMonitor, screen, shell } from 'electron';
import { existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { ConfigStore } from './config.js';
import { ActivityClock } from './activity.js';
import { Worker } from 'node:worker_threads';
import { createTray } from './tray.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = join(ROOT, 'assets');
const PAGES = join(ROOT, 'src', 'renderer');
const PRELOAD = join(ROOT, 'src', 'preload', 'preload.cjs');

const isSmoke = process.argv.includes('--smoke');
if (isSmoke && !process.argv.some(arg => arg.startsWith('--user-data-dir='))) {
  app.setPath('userData', mkdtempSync(join(tmpdir(), 'pidun-smoke-')));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
// 允许无用户手势时播放提示音与节拍音
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let config, clock, activity, poll, inviteTimeout, trayController;
const away = new Map();
let petWindow = null, panelWindow = null;
let rhythmActive = false;
let pattern, startedAt;
let bgmWorker = null, bgmStatus = null;
let petMode = 'compact';
let dragState = null;
let firstRun = false;
let previewUntil = 0;
let rhythmConfig;
const PET_SIZES = {
  invite: { width: 286, height: 174 },
  rhythm: { width: 300, height: 540 },
  mini: { width: 240, height: 230 }
};

const isDev = process.argv.includes('--dev');
if (isSmoke) {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('did-fail-load', (_ev, code, desc, url) => console.error('[smoke] did-fail-load', code, desc, url));
    contents.on('render-process-gone', (_ev, details) => console.error('[smoke] render-process-gone', details.reason));
  });
}

app.whenReady().then(() => {
  const configPath = join(app.getPath('userData'), 'config.json');
  firstRun = !existsSync(configPath);
  config = new ConfigStore(configPath);
  if (firstRun) config.save();
  clock = new ActivityClock();

  app.setAppUserModelId('com.buttlifting.rhythmmaster');
  app.setLoginItemSettings({ openAtLogin: config.get().reminder.openAtLogin });

  createPetWindow();
  createPanelWindow();
  trayController = createTray({
    iconPath: join(ASSETS, 'icon.png'),
    getState: () => ({ config: config.get(), rhythmActive }),
    onAction: handleAction
  });
  registerShortcuts();
  registerIpc();
  config.on('change', (cfg) => {
    if (cfg.reminder.dnd) closeInvite();
    if (petMode === 'compact' && petWindow?.getSize()[0] !== compactSize().width) setPetMode('compact');
    syncPetVisibility();
    broadcast('config:update', cfg);
  });

  for (const [leave, returnEvent] of [['lock-screen', 'unlock-screen'], ['suspend', 'resume']]) {
    powerMonitor.on(leave, () => {
      if (!away.has(leave)) away.set(leave, Date.now());
      updateActivity();
    });
    powerMonitor.on(returnEvent, () => {
      away.delete(leave);
      updateActivity();
    });
  }
  updateActivity();
  trayController.refresh();
  poll = setInterval(updateActivity, 1000);
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--preview-reminder')) previewReminder();
    else openPanel();
  });
  if (process.argv.includes('--preview-reminder')) {
    petWindow.webContents.once('did-finish-load', () => setTimeout(previewReminder, 1500));
  }

  if (isSmoke) {
    setTimeout(async () => {
      try {
        const petClass = await petWindow.webContents.executeJavaScript('document.body.className');
        const panelTime = await panelWindow.webContents.executeJavaScript('document.getElementById("activity-status").textContent');
        const modelReady = await petWindow.webContents.executeJavaScript('!!document.querySelector("#cat-host canvas")');
        const onPet = code => petWindow.webContents.executeJavaScript(code);
        const waitForPet = async code => {
          for (let attempt = 0; attempt < 30; attempt++) {
            if (await onPet(code)) return true;
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          return false;
        };

        config.patch({ reminder: { sound: true }, rhythm: { audioMode: 'bgm-sync' } });
        clock.reset(Date.now() - 60 * 60_000);
        updateActivity();
        const invite = await waitForPet('document.body.classList.contains("mode-invite")');
        const waitForAudio = async () => {
          for (let attempt = 0; attempt < 35; attempt++) {
            if (petWindow.webContents.isCurrentlyAudible()) return true;
            await new Promise(resolve => setTimeout(resolve, 40));
          }
          return false;
        };
        const reminderAudible = await waitForAudio();
        await onPet('document.getElementById("btn-invite-active").click()');
        const markedActive = await waitForPet('document.body.classList.contains("mode-compact")');
        await new Promise(resolve => setTimeout(resolve, 800));
        config.patch({ reminder: { sound: false } });
        clock.reset(Date.now() - 60 * 60_000);
        updateActivity();
        await waitForPet('document.body.classList.contains("mode-invite")');
        config.patch({ reminder: { sound: true } });
        await onPet('document.getElementById("invite-cat").dispatchEvent(new MouseEvent("dblclick"))');
        const training = await waitForPet('document.body.classList.contains("mode-rhythm")');
        const fallbackAudible = await waitForAudio();
        await onPet('document.getElementById("btn-rhythm-mini").click()');
        const mini = await waitForPet(`document.body.classList.contains('mode-mini')
          && document.querySelector('#rhythm-pet').getBoundingClientRect().height === 65
          && document.querySelector('#btn-rhythm-stop').getBoundingClientRect().bottom <= innerHeight`);
        await onPet('window.api.invoke("rhythm:complete")');
        const completed = await waitForPet('document.querySelector("#toast").textContent.includes("今日训练 1 次")');
        const today = config.get().activity[new Date().toLocaleDateString('sv-SE')];
        const ok = modelReady && petClass.includes('mode-compact') && panelTime === '60 分钟后提醒'
          && invite && markedActive && training && mini && completed && reminderAudible && fallbackAudible
          && today.active === 1 && today.training === 1 && today.seconds === 60;
        console.log(ok ? 'SMOKE_OK' : 'SMOKE_FAIL', JSON.stringify({
          petClass, panelTime, modelReady, invite, markedActive, training, mini, completed, reminderAudible, fallbackAudible, today
        }));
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
  clearInterval(poll);
  clearTimeout(inviteTimeout);
  bgmWorker?.postMessage('stop');
});

function compactSize() {
  const scale = Math.max(100, config.get().pet.scale) / 100;
  return { width: Math.round(160 * scale), height: Math.round(174 * scale) };
}

function createPetWindow() {
  const cfg = config.get();
  const size = compactSize();
  const display = screen.getPrimaryDisplay().workArea;
  const x = cfg.pet.x ?? (display.x + display.width - size.width - 20);
  const y = cfg.pet.y ?? (display.y + display.height - size.height - 20);

  petWindow = new BrowserWindow({
    x, y,
    width: size.width, height: size.height,
    frame: false, transparent: true, resizable: false, show: false,
    hasShadow: false, skipTaskbar: true, alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  petWindow.setAlwaysOnTop(true, 'floating');
  petWindow.loadFile(join(PAGES, 'pet', 'pet.html'));
  petWindow.once('ready-to-show', syncPetVisibility);
  petWindow.on('closed', () => { petWindow = null; });
  if (isDev) petWindow.webContents.openDevTools({ mode: 'detach' });
}

function createPanelWindow() {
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
  panelWindow.on('close', (e) => {
    if (!app.isQuitting) { e.preventDefault(); panelWindow.hide(); }
  });
  panelWindow.on('closed', () => { panelWindow = null; });
  if (isDev) panelWindow.webContents.openDevTools({ mode: 'detach' });
}

function syncBgmMode() {
  const want = !isSmoke && rhythmActive && rhythmConfig?.audioMode === 'bgm-sync';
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
  } else if (!want && (bgmWorker || bgmStatus)) {
    bgmWorker?.postMessage('stop');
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

function syncPetVisibility() {
  if (!petWindow || petWindow.isDestroyed()) return;
  const { pet } = config.get();
  if (pet.visible || petMode !== 'compact') {
    if (!petWindow.isVisible()) petWindow.showInactive();
  } else {
    petWindow.hide();
  }
}

function closeInvite() {
  clearTimeout(inviteTimeout);
  if (petMode === 'invite') setPetMode('compact');
}

function showInvite() {
  clearTimeout(inviteTimeout);
  setPetMode('invite', { cue: true, playful: Math.random() < .35 });
  inviteTimeout = setTimeout(closeInvite, 10_000);
}

function previewReminder() {
  if (rhythmActive) return;
  previewUntil = Date.now() + 5 * 60_000;
  showInvite();
  broadcast('activity:update', petActivity());
}

function petActivity() {
  return previewUntil > Date.now()
    ? { ...activity, due: true, away: false, muted: false, progress: 1, remainingMs: 0 }
    : activity;
}

function updateActivity(now = Date.now()) {
  const cfg = config.get();
  activity = clock.update(now, {
    ...cfg.reminder,
    idleSeconds: isSmoke ? 0 : powerMonitor.getSystemIdleTime(),
    awaySince: away.size ? Math.min(...away.values()) : null,
    muted: cfg.reminder.dnd,
    training: rhythmActive || previewUntil > now
  });
  if (previewUntil > now) {
    broadcast('activity:update', petActivity());
    return;
  }
  if (activity.away || !activity.due || activity.muted) closeInvite();
  if (activity.cue) {
    showInvite();
    config.recordActivity('reminders');
  }
  broadcast('activity:update', activity);
}

function setPetMode(mode, payload = {}) {
  petMode = mode;
  const size = mode === 'compact' ? compactSize() : PET_SIZES[mode];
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
    petWindow.webContents.send('pet:state', { mode, ...payload });
    syncPetVisibility();
  }
}

function startRhythm(reason = 'manual') {
  if (rhythmActive) return;
  rhythmActive = true;
  previewUntil = 0;
  clearTimeout(inviteTimeout);
  const cfg = config.get();
  rhythmConfig = { ...cfg.rhythm, sound: cfg.reminder.sound && cfg.rhythm.sound };
  syncBgmMode();
  pattern = pickPattern(pattern);
  startedAt = Date.now();
  setPetMode('rhythm');
  broadcast('rhythm:start', { reason, config: rhythmConfig, pattern, startedAt });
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
    case 'rhythm:start': startRhythm(payload?.reason || 'manual'); break;
    case 'rhythm:stop': stopRhythm(); break;
    case 'rhythm:toggleMini':
      if (rhythmActive) setPetMode(petMode === 'mini' ? 'rhythm' : 'mini');
      break;
    case 'ui:openPanel': openPanel(); break;
    case 'pet:activate':
      if (previewUntil > Date.now() || (activity?.due && !activity.away && !activity.muted)) startRhythm('invite');
      else openPanel();
      break;
    case 'reminder:toggleDnd':
      config.patch({ reminder: { dnd: !config.get().reminder.dnd } });
      updateActivity();
      trayController.refresh();
      break;
    case 'reminder:active':
    case 'reminder:snooze':
      if (previewUntil > Date.now()) {
        previewUntil = 0;
        closeInvite();
        updateActivity();
        break;
      }
      if (!activity?.due || rhythmActive) break;
      if (action === 'reminder:snooze') {
        clock.snooze(Date.now(), config.get().reminder.snoozeMinutes);
        closeInvite();
        break;
      }
      clock.reset(Date.now());
      closeInvite();
      config.recordActivity('active');
      updateActivity();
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
    activity, firstRun, rhythmConfig,
    rhythmActive, pattern, startedAt,
    petMode,
    bgm: bgmStatus || { supported: true, playing: false, bpm: config.get().rhythm.bpm, source: 'internal' }
  }));
  ipcMain.handle('ui:guide', (_e, guide) => {
    if (guide === 'china') return shell.openExternal('https://dg.cnsoc.org/article/04/J4-AsD_DR3OLQMnHG0-jZA.html');
    if (guide === 'who') return shell.openExternal('https://www.who.int/publications/i/item/9789240015128');
  });
  ipcMain.handle('config:patch', (_e, partial) => {
    const { intervalMinutes, openAtLogin } = config.get().reminder;
    const cfg = config.patch(partial);
    if (openAtLogin !== cfg.reminder.openAtLogin) app.setLoginItemSettings({ openAtLogin: cfg.reminder.openAtLogin });
    trayController.refresh();
    if (intervalMinutes !== cfg.reminder.intervalMinutes) {
      clock.reset(Date.now());
      closeInvite();
    }
    updateActivity();
    return cfg;
  });
  for (const action of [
    'rhythm:start', 'rhythm:stop', 'rhythm:toggleMini', 'pet:activate', 'ui:openPanel',
    'reminder:active', 'reminder:snooze', 'reminder:toggleDnd', 'app:quit'
  ]) {
    ipcMain.handle(action, (_e, payload) => {
      handleAction(action, payload);
      return true;
    });
  }
  ipcMain.handle('rhythm:complete', () => {
    if (!rhythmActive) return false;
    const cfg = config.recordActivity('training', rhythmConfig.durationSeconds);
    clock.reset(Date.now());
    stopRhythm();
    updateActivity();
    const today = new Date().toLocaleDateString('sv-SE');
    broadcast('pet:toast', '完成啦！今日训练 ' + cfg.activity[today].training + ' 次');
    return true;
  });

  ipcMain.on('pet:drag-start', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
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
    const { origin } = dragState;
    dragState = null;
    if (petWindow && !petWindow.isDestroyed()) {
      const [x, y] = petWindow.getPosition();
      if (x !== origin[0] || y !== origin[1]) config.patch({ pet: { x, y } });
    }
  });
}
