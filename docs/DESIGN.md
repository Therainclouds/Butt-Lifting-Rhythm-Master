# 架构与逻辑设计说明

## 1. 进程与模块

```text
Electron Main (src/main/)
├── index.js        生命周期、窗口、托盘、全局快捷键、IPC 编排
├── config.js       ConfigStore：校验/裁剪/原子持久化/按天统计
├── defaults.js     默认配置与取值上下限（108 BPM）
├── activity.js     ActivityClock：累计电脑使用时间、离开判断、稍后与重试
├── audio-sync.js   BgmSync：WASAPI 环回采集 + BPM/拍点相位估计
└── tray.js         托盘菜单与 tooltip

Preload (src/preload/preload.cjs)
└── contextBridge 白名单通道（含 bgm:status），renderer 无 Node 权限

Renderer
├── pet/pet.html|css|js        3D 屁墩、活动提醒卡、训练与迷你视图
├── panel/panel.html|css|js    基础设置、活动记录和健康指南
├── assets/pudding/            开源 CC0 猫咪素材（svg / css / js / LICENSE-ASSETS.md）
└── shared/
    ├── audio.js               鼓点（底鼓/军鼓/踩镲）+ 夹住/放松动作音 + 提醒音 + 语音
    ├── rhythm.js              108 BPM 单轨谱面 + RhythmEngine（内置/BGM 双时钟）
    ├── tracks.js              纯数据封装：buildTrackData
    └── board.js               DOM 单轨下落看板（金色「夹住」条 + 判定线 + 空白放松）
```

核心 `config.js / activity.js / rhythm.js / tracks.js` 不依赖 Electron 或 DOM，可直接用 Node 单测（`npm run check`）。

## 2. 计时与提醒

- 应用启动即计时。主进程每秒读取系统空闲时间，并监听锁屏、解锁、休眠与恢复。
- 短暂锁屏或休眠暂停计时。离开满 5 分钟后，恢复时重新开始一个完整间隔。
- 到期后桌宠展开提醒卡，10 秒后收起。无人处理时按稍后间隔自动再提醒一次。点击「稍后」重新安排提醒，点击「已活动」或完成训练则重新计时。
- 免打扰、离开电脑和训练期间抑制弹卡。设置页保存本地的每日提醒、活动和训练记录。

## 3. 训练与音频

### BGM 节拍估计（`src/main/audio-sync.js`）
1. `system-loopback`（`koffi` + 预编译 `libsystem_loopback`）在 Windows 上使用网易云进程环回采集。其他平台沿用系统环回。只在选用跟拍音源的训练中启动采集线程。
2. 每 1024 帧（约 21.3ms）计算一阶低通能量 `bass`，取正差分 `flux` 作起音包络，保留 6 秒滑动窗口。
3. 自适应阈值 `mean + max(0.00008, 1.15σ)` 检测局部峰值，起音间隔 ≥ 220ms。
4. 对 60–180 BPM 对应滞后区间做自相关，90–140 BPM 给 1.08 先验加权，EMA 平滑 BPM。
5. 用最近 24 个起音的 `(t × bpm/60) mod 1` 做圆形相位平均锁定第一拍；每 100ms 广播 `{supported, playing, bpm, phase, confidence, energy}`。
6. 能量低于阈值 2.5 秒视为音乐停止；BGM 模式关闭内置合成鼓点，避免叠音。

### 单轨谱面（`src/renderer/shared/rhythm.js`）
- 对齐参考视频「1 分钟用屁股弹钢琴」：默认 108 BPM，60 秒 = 108 拍 = **52 次「夹住」+ 56 拍放松**；每次「夹住」1 拍，随后 1 拍空白放松，每 13 轮在第 4 轮插入 2 拍深呼气（`BREATH_EVERY = 13, BREATH_OFFSET = 3`）。
- 严格 `lift → relax` 交替，无连续提臀；所有边界 `t = beatIndex × 60 / bpm` 落在整拍、无累积误差；末尾不足 2 拍时并入上一段放松，保证结尾必为放松。
- `notes`：每个「夹住」段对应一颗下落金色圆角条；`relax` 段不生成音符，由空白表达。
- `beats`：1/3 拍底鼓、2/4 拍军鼓、八分踩镲、每 16 拍重音，作为稳定卡点时钟。
- `RhythmEngine.schedule()`：25ms 轮询前瞻 120ms，以 `AudioContext.currentTime` 精确调度 `playBeat` 与 `playActionCue`（夹住=明亮钢琴短音，放松=柔和低音）；BGM 模式按相位增量累加拍数驱动，BPM 变化 > 6 时按当前进度无缝重建谱面，`elapsed` 单调不倒退。

### 单轨看板与布丁猫状态联动（`src/renderer/shared/board.js`、`pet/pet.js`）
- `RhythmBoard` 用 DOM 渲染单个轨道：`lookahead = 2.4` 拍，`y = judgeY - (note.time - elapsed) × pxPerSec`，条高约 `0.76 × 拍距`；命中判定线时 `.hit` 提亮并触发金色光晕，判定线下方 `放松` 胶囊在空白段亮起。
- 坐椅火柴人 SVG 的臀部金色光环随 `is-lift` 放大增亮，大号动作文字「夹住」/「放松」与提示语同步切换；无多轨、无按键、无得分/连击/FEVER。
- 开源 CC0 布丁猫由 `PuddingCat.create()` 挂载到紧凑态与邀请卡，`PuddingCat.setState()` 统一切换状态：`idle`（待机眨眼）、`work`（专注敲键盘）、`waiting`（久坐提醒抬爪）、`happy`（夹住）、`listen`（放松）、`poke`（点击反馈）；眼睛跟随指针，悬停耳朵竖起。

## 4. 验证

```bash
npm run check             # 活动时钟、记录、谱面、跟拍和脚本检查
npx electron . --smoke --user-data-dir=./smoke-profile    # 使用独立目录验证提醒与训练流程
```
