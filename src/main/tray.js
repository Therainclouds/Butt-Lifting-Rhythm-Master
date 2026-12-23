import { Menu, Tray, nativeImage } from 'electron';

export function formatMMSS(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

export function createTray({ iconPath, getState, onAction }) {
  const image = nativeImage.createFromPath(iconPath);
  const tray = new Tray(image.resize({ width: 20, height: 20 }));
  tray.setToolTip('提臀大师');

  function refresh() {
    const { timer, config, rhythmActive } = getState();
    const phaseLabel = timer.phase === 'work' ? '专注工作'
      : timer.phase === 'shortBreak' ? '短休息' : '长休息';
    const bgmTag = config.rhythm.audioMode === 'bgm-sync' ? ' · BGM同步' : '';
    const status = rhythmActive ? ('提臀节奏进行中' + bgmTag)
      : timer.running ? `${phaseLabel} · ${formatMMSS(timer.remainingMs)}${bgmTag}` : `${phaseLabel} · 已暂停`;
    tray.setToolTip(`提臀大师 · ${status}`);

    const menu = Menu.buildFromTemplate([
      { label: '提臀大师  ·  ' + status, enabled: false },
      { type: 'separator' },
      { label: timer.running ? '暂停番茄钟' : '开始番茄钟', click: () => onAction('timer:toggle') },
      { label: '开始 1 分钟提臀节奏', click: () => onAction('rhythm:start') },
      { type: 'separator' },
      { label: '打开控制面板', accelerator: 'CommandOrControl+Alt+B', click: () => onAction('ui:openPanel') },
      { label: config.reminder.dnd ? '关闭免打扰' : '开启免打扰', accelerator: 'CommandOrControl+Alt+M', click: () => onAction('reminder:toggleDnd') },
      { label: config.reminder.clickThrough ? '恢复宠物可交互' : '宠物鼠标穿透', accelerator: 'CommandOrControl+Alt+P', click: () => onAction('ui:toggleClickThrough') },
      { type: 'separator' },
      { label: config.reminder.openAtLogin ? '取消开机自启' : '开机自启', click: () => onAction('config:toggleLogin') },
      { label: '退出', click: () => onAction('app:quit') }
    ]);
    tray.setContextMenu(menu);
  }

  return { tray, refresh };
}
