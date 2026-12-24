# 提臀大师 · Butt-Lifting Rhythm Master

一只住在桌面上的 3D 柯基。应用启动后自动计时，默认每 60 分钟提醒活动。提醒时双击屁墩，就能跟着节奏交替夹住、放松。

<p align="center">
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

开练前可在设置或提醒卡选择内置节拍或网易云跟拍。下落条到达判定线时夹住，看到「放松」时松开。训练窗支持暂停、结束和迷你视图。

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
- **显示「内置节拍」** 时，按内置节奏继续。歌曲前奏、弱鼓点或暂停可能导致节拍无法锁定。提示音开启时，回退期间会播放内置节拍。锁定网易云拍点后，桌宠停止播放内置节拍，以便跟随网易云客户端的声音。
- **始终无法锁定** 时，先确认桌面客户端正在输出声音。实测中曾出现能收到音频、但数秒内无法稳定识别拍点的情况。跟拍模式只显示当前次数，整轮倒计时独立运行。

Windows 仅在跟拍训练期间通过 WASAPI 获取 `cloudmusic.exe` 进程树的播放音频。程序在本机分析短时低频变化，不采集麦克风，不保存或上传音频，不读取曲名、扫描音乐目录或下载歌曲。其他平台的电脑音频模式使用系统混音，无法隔离网易云。

## 桌宠和活动提醒

- 提醒卡 10 秒后收起，默认 5 分钟后自动再提醒一次。点击「稍后」可自行延后，点击「已活动」或完成训练会重新计时。
- 锁屏暂停计时。锁屏或空闲满 5 分钟后，恢复使用时重新计时。应用通过电脑使用状态估算提醒时机。
- 平时双击屁墩打开设置，提醒到期后双击进入训练。通过右键菜单或托盘也能打开设置。
- 记录保存在本地，包括今日提醒与活动次数、累计训练时长及连续活动天数。原番茄钟历史保留在原来的配置中。
- 60 分钟默认值参考[中国居民膳食指南（2022）](https://dg.cnsoc.org/article/04/J4-AsD_DR3OLQMnHG0-jZA.html)。[WHO 指南](https://www.who.int/publications/i/item/9789240015128)建议减少久坐，用身体活动替代部分久坐时间。

| Windows 快捷键 | 操作 |
| --- | --- |
| `Ctrl + Alt + B` | 打开设置 |
| `Ctrl + Alt + R` | 开始一轮训练 |
| `Ctrl + Alt + M` | 切换免打扰 |

关闭设置后应用仍驻留托盘。要完全退出，请使用托盘或宠物右键菜单。配置保存在 Electron 用户数据目录的 `config.json`，Windows 默认路径为 `%APPDATA%\butt-lifting-rhythm-master\config.json`。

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

看到 `SMOKE_OK` 表示桌宠、3D 画布和设置页加载成功，并通过模拟到期、活动确认、双击训练、迷你视图及完成入账检查。网易云实际播放的识别精度需实测。

## 代码与角色资产

- [主进程](src/main/) 管理窗口、托盘、计时和提醒。[网易云采集](src/main/netease.js) 与 [节拍分析](src/main/audio-sync.js) 在工作线程中运行。
- [节奏引擎](src/renderer/shared/rhythm.js) 使用 [节奏定义](src/renderer/shared/patterns.js) 生成谱面，统一驱动轨道、文字和角色动作。
- [屁墩渲染器](src/renderer/pet/pidun.js) 用 Three.js 加载 [动态 GLB](assets/pidun/pidun-C-motion.glb)，包含待机、点击和训练三段动画。
- [角色设定](docs/pidun/C.png) · [建模参考图](docs/pidun/hunyuan/) · [Blender 动画工程](assets/pidun/pidun-C-motion.blend) · [动作预览视频](assets/pidun/pidun-preview.mp4)

3D 加载失败时使用备用桌宠「布丁」。其素材来自 [dsh-pudding-pet](https://github.com/zbzbhs/dsh-pudding-pet)，详见[素材授权声明](src/renderer/assets/pudding/LICENSE-ASSETS.md)。该声明仅适用于对应的布丁素材，不涵盖屁墩模型或整个项目。
