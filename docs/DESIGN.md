# 架构与逻辑设计说明

## 1. 进程与模块

```text
Electron Main (src/main/)
├── index.js        生命周期、窗口、托盘、全局快捷键、IPC 编排
├── config.js       ConfigStore：校验/裁剪/原子持久化/按天统计
├── defaults.js     默认配置与取值上下限（108 BPM）
├── timer.js        PomodoroTimer：纯逻辑状态机（EventEmitter）
├── reminders.js    ReminderPolicy：触发、抑制、稍后、升级
├── audio-sync.js   BgmSync：WASAPI 环回采集 + BPM/拍点相位估计
└── tray.js         托盘菜单与 tooltip

Preload (src/preload/preload.cjs)
└── contextBridge 白名单通道（含 bgm:status），renderer 无 Node 权限

Renderer
├── pet/pet.html|css|js        桌面宠物（CC0 布丁猫）+ 黑金邀请卡 + 黑金竖屏单轨节奏
├── panel/panel.html|css|js    360×520 极简控制面板
├── assets/pudding/            开源 CC0 猫咪素材（svg / css / js / LICENSE-ASSETS.md）
└── shared/
    ├── audio.js               鼓点（底鼓/军鼓/踩镲）+ 夹住/放松动作音 + 提醒音 + 语音
    ├── rhythm.js              108 BPM 单轨谱面 + RhythmEngine（内置/BGM 双时钟）
    ├── tracks.js              纯数据封装：buildTrackData
    └── board.js               DOM 单轨下落看板（金色「夹住」条 + 判定线 + 空白放松）
```

核心 `config.js / timer.js / reminders.js / rhythm.js / tracks.js` 不依赖 Electron 或 DOM，可直接用 Node 单测（`npm run check`）。

## 2. 番茄钟状态机

- `endAt`：运行时的唯一时间基准；`remainingMs`：暂停时冻结剩余值。
- `tick()`（250ms）：`now < endAt` 检查微提醒刻度；`now >= endAt` 且超时 `> 5s`（休眠）只推进一个阶段并暂停；否则正常 `advance()`。
- 微提醒 `nextNudgeAt` 锚定阶段起点，暂停顺延暂停时长；跨越多个刻度只发一次并对齐未来刻度；距阶段结束不足 5 秒不提醒。
- `powerMonitor.suspend` 冻结计时，`resume` 无缝续跑；修改时长只影响下一阶段；手动「跳过」切换阶段后保持暂停。

## 3. 提醒事件流

```text
timer.emit(nudge | phaseChange | sleepCatchUp)
        ▼
ReminderPolicy.trigger(kind)
        ├─ 抑制判定：dnd → quietHours → snooze
        └─ 通过 ──► emit('cue') ──► 布丁猫 waiting + 黑金邀请卡 + 柔和提示音 + Notification(silent:true)
                              ├─ nudge / workEnd：固定文案「久坐很久了，该提臀了」
                              ├─ workEnd 且开启自动开始：直接进入 1 分钟节奏
                              ├─ 20s 未确认 ──► emit('escalate')（仅 1 次，布丁猫 poke）
                              └─ 45s 后自动 dismiss
```

宠物窗口三种尺寸由主进程 `PET_SIZES` 锚定右下角扩展/收缩：`compact 128×138`、`invite 286×150`、`rhythm 300×540`；扩展态临时解除鼠标穿透，回到紧凑态恢复用户设定。

## 4. 108 BPM 单轨节奏与 CC0 宠物联动

### BGM 节拍估计（`src/main/audio-sync.js`）
1. `system-loopback`（`koffi` + 预编译 `libsystem_loopback`）以 WASAPI loopback 采集系统混音为 48kHz 单声道 Float32 PCM，`excludePid: process.pid` 排除自身。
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

## 5. 验证

```bash
npm run check             # 7 项：配置裁剪/持久化/计时/提醒抑制/108 BPM 谱面/语法与素材
npx electron . --smoke    # Electron 双窗口加载与首屏状态冒烟
```
