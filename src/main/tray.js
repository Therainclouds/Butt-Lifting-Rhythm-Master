import { Menu, Tray, nativeImage } from 'electron';

export function createTray({ iconPath, getState, onAction }) {
  const image = nativeImage.createFromPath(iconPath);
  const tray = new Tray(image.resize({ width: 20, height: 20 }));
  tray.on('double-click', () => onAction('ui:openPanel'));

  function refresh() {
    const { config, rhythmActive } = getState();
    const status = rhythmActive ? '提臀节奏进行中' : config.reminder.dnd ? '免打扰' : '活动提醒运行中';
    tray.setToolTip('提臀大师 · ' + status);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '打开设置', click: () => onAction('ui:openPanel') },
      { label: '开始 1 分钟提臀节奏', enabled: !rhythmActive, click: () => onAction('rhythm:start') },
      { label: config.reminder.dnd ? '关闭免打扰' : '开启免打扰', click: () => onAction('reminder:toggleDnd') },
      { type: 'separator' },
      { label: '退出', click: () => onAction('app:quit') }
    ]));
  }

  return { refresh };
}
