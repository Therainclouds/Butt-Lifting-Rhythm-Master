# 提臀大师 · Butt-Lifting Rhythm Master

一只住在桌面上的 3D 柯基，陪你专注，也提醒你活动。久坐提醒弹出时，点「开始 1 分钟」，跟着屁墩的动作和下落条交替夹住、放松。全程坐着就能跟练，无需按键。

<p align="center">
  <img src="docs/pidun/panel.png" alt="控制面板，包含番茄钟、屁墩和节拍设置" height="420">
  &nbsp;
  <img src="docs/pidun/rhythm.png" alt="长短交替训练，屁墩背向用户示范放松动作" height="420">
</p>

## 从源码启动

推荐 **Windows 11 x64**。需要 Git、Node.js 22.12 或更高版本和 npm。本项目主要在 Windows 上验证，macOS 和 Linux 尚未实机验证。

```sh
git clone https://github.com/Therainclouds/Butt-Lifting-Rhythm-Master.git
cd Butt-Lifting-Rhythm-Master
npm ci
npm start
```

首次安装会下载 Electron，项目的 `.npmrc` 已配置镜像。运行时直接加载仓库中的 GLB，无需安装 Blender 或登录混元。

**第一次跟练建议选择「内置合成鼓点」**。双击屁墩打开面板，在「节拍来源」选择内置鼓点，保留 108 BPM，点击「随机提臀节奏 · 1 分钟」。下落条到达判定线时夹住，看到「放松」时松开。需要中断时点「暂停」或「结束」。

## 三种随机节奏

每次开练抽取一种节奏，同一次应用运行里相邻两轮不重复。下面的次数按内置 108 BPM、完整 60 秒计算。

| 节奏 | 跟练方式 | 每轮夹住次数 |
| --- | --- | ---: |
| 轻快单拍 | 夹 1 拍、松 1 拍，每 13 组有一次放松延长到 2 拍 | 52 |
| 稳稳双拍 | 夹 2 拍、松 2 拍 | 27 |
| 长短交替 | 两组单拍接一组双拍，循环进行 | 41 |

每轮以放松结束。训练完成后计入今日次数。程序不检测身体动作，计数代表节奏提示和完成的训练轮次。

## 跟随网易云音乐（实验功能）

Windows 首次启动默认选择「跟随网易云音乐」。打开网易云音乐**桌面客户端**，播放鼓点清晰的歌曲，再启动训练。浏览器里的网易云网页不在采集范围内。

- **显示「网易云音乐」** 时，已锁定实时节拍。短暂丢拍会沿用当前速度。变速时保留轨道已经走过的拍数。
- **显示「内置节拍」** 时，按面板设置的速度继续。歌曲前奏、弱鼓点或暂停可能导致节拍无法锁定。需要听到合成鼓点时，请直接选择「内置合成鼓点」。
- **始终无法锁定** 时，先确认桌面客户端正在输出声音。实测中曾出现能收到音频、但数秒内无法稳定识别拍点的情况。跟拍模式只显示当前次数，整轮倒计时独立运行。

Windows 仅在跟拍训练期间通过 WASAPI 获取 `cloudmusic.exe` 进程树的播放音频。程序在本机分析短时低频变化，不采集麦克风，不保存或上传音频，不读取曲名、扫描音乐目录或下载歌曲。其他平台的电脑音频模式使用系统混音，无法隔离网易云。

## 桌宠和番茄钟

单击屁墩会触发回弹和抬爪，拖动可调整位置，双击打开面板，右键可进入快捷菜单。默认专注 25 分钟，每 10 分钟提醒一次。可以在面板中调整提醒间隔或打开免打扰。

| Windows 快捷键 | 操作 |
| --- | --- |
| `Ctrl + Alt + B` | 打开控制面板 |
| `Ctrl + Alt + R` | 开始一轮训练 |
| `Ctrl + Alt + P` | 切换鼠标穿透，宠物点不动时可用它恢复 |
| `Ctrl + Alt + M` | 切换免打扰 |

关闭面板后应用仍驻留托盘。要完全退出，请使用托盘或宠物右键菜单。配置和每日统计保存在 Electron 用户数据目录的 `config.json`，Windows 默认路径为 `%APPDATA%\butt-lifting-rhythm-master\config.json`。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动应用并打开开发者工具 |
| `npm run check` | 验证计时、提醒、谱面、实时测拍、音源切换和脚本语法 |
| `npm run pack` | 构建当前平台的应用目录 |
| `npm run dist` | 构建安装包，Windows 使用 NSIS，输出至 `dist/` |

在 Windows PowerShell 中可用独立配置执行启动检查，避免影响日常统计。

```powershell
npx electron . --smoke "--user-data-dir=$env:TEMP\pidun-smoke"
```

看到 `SMOKE_OK` 表示桌宠窗口、3D 画布和默认计时显示已加载。此检查不验证真实音乐的识别精度。

## 代码与角色资产

- [主进程](src/main/) 管理窗口、托盘、计时和提醒。[网易云采集](src/main/netease.js) 与 [节拍分析](src/main/audio-sync.js) 在工作线程中运行。
- [节奏引擎](src/renderer/shared/rhythm.js) 使用 [节奏定义](src/renderer/shared/patterns.js) 生成谱面，统一驱动轨道、文字和角色动作。
- [屁墩渲染器](src/renderer/pet/pidun.js) 用 Three.js 加载 [动态 GLB](assets/pidun/pidun-C-motion.glb)，包含待机、点击和训练三段动画。
- [角色设定](docs/pidun/C.png) · [建模参考图](docs/pidun/hunyuan/) · [Blender 动画工程](assets/pidun/pidun-C-motion.blend) · [动作预览视频](assets/pidun/pidun-preview.mp4)

3D 加载失败时使用备用桌宠「布丁」。其素材来自 [dsh-pudding-pet](https://github.com/zbzbhs/dsh-pudding-pet)，详见[素材授权声明](src/renderer/assets/pudding/LICENSE-ASSETS.md)。该声明仅适用于对应的布丁素材，不涵盖屁墩模型或整个项目。
