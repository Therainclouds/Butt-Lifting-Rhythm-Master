# 提臀大师 1.0.0 · Mac 本地版

基于 [Therainclouds 的源码 394678e](https://github.com/Therainclouds/Butt-Lifting-Rhythm-Master/tree/394678e3ecf5814dac9ed8afc6a0f85be64487aa)，使用 Electron 45.8.2。当前安装包适用于 Apple 芯片 Mac，声明的最低系统为 macOS 13。本地临时签名，未做 Apple 公证。原项目对备用桌宠「布丁」的素材授权说明与主程序、柯基模型分开，详见上游 README。

## 使用

- 已有应用时直接打开「提臀大师」。需要重装时打开 DMG，把应用拖进「应用程序」文件夹。应用自带运行环境和模型，日常使用不需要 Node.js 或 Blender。
- 第一次打开会显示设置。默认每 60 分钟提醒，可改为 15 至 120 分钟。点「开始 1 分钟训练」可立即体验。提示次数只代表节奏引导，程序不检测动作。
- 拖动柯基调整位置，平时双击打开设置，提醒到期后双击进入训练。也可以通过菜单栏图标操作。关闭设置后桌宠继续运行。按 ⌘Q 或从菜单栏选择「退出」可完全关闭。
- 默认用「内置节拍」。macOS 14.2 及以上可选「跟随电脑音频」，开始训练后可能请求系统音频权限。该模式分析系统混音，无法只跟随网易云。暂停或结束训练时停止分析。没有稳定拍点时回退到内置节拍。

## 重新构建

用 macOS 自带命令行工具和本机架构的 Node.js 22.12 以上版本，在源码目录执行以下命令。

```sh
npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --replace-registry-host=always
npm run dist:mac
```

脚本安装锁定版本的 Electron、生成图标、运行项目检查、打包并签名，在临时配置中进行静默启动测试，最后生成并校验 DMG。Apple 芯片版输出在 `dist/mac-arm64/提臀大师.app` 和 `dist/提臀大师-1.0.0-mac-arm64.dmg`。该流程使用本地签名，不上传构建产物。

要验证完整的 60 秒计时，可在构建后运行以下命令。训练记录和窗口截图都保存在新建的临时目录。测试仅检查系统音频组件能否加载，不会开启音频采集。

```sh
profile="$(mktemp -d)"
echo "$profile"
"dist/mac-arm64/提臀大师.app/Contents/MacOS/提臀大师" \
  --smoke --mute-audio --full-round --snapshots --user-data-dir="$profile"
```
