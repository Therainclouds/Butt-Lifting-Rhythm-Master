#!/bin/bash
# Local native-architecture build. No developer account or publishing step.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo "请在 Mac 上构建" >&2; exit 1; }
arch="$(node -p process.arch)"
version="$(node -p "require('./package.json').version")"
out=dist/mac
[[ "$arch" == arm64 ]] && out=dist/mac-arm64
app="$out/提臀大师.app"
dmg="dist/提臀大师-$version-mac-$arch.dmg"
resources="$app/Contents/Resources"
frameworks="$app/Contents/Frameworks"
native="$resources/app.asar.unpacked/node_modules"

node node_modules/electron/install.js
node scripts/gen-icons.mjs --mac
node scripts/check.mjs
export CSC_IDENTITY_AUTO_DISCOVERY=false
node_modules/.bin/electron-builder --mac dir "--$arch" --publish never \
  --config.electronDist=node_modules/electron/dist --config.npmRebuild=false
node - "$resources/app.asar" <<'NODE'
const asar = require('@electron/asar');
const names = asar.listPackage(process.argv[2]);
const extra = names.filter(name => /^\/(?:docs|scripts)\/|\.blend$|\.mp4$|\.npmrc$/.test(name));
if (extra.length) throw new Error('不应打包的文件 ' + extra.join(', '));
for (const file of [
  '/assets/pidun/pidun-C-motion.glb',
  '/node_modules/three/build/three.module.js',
  '/node_modules/three/build/three.core.js',
  '/node_modules/three/examples/jsm/loaders/GLTFLoader.js',
  '/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js',
  '/node_modules/three/examples/jsm/utils/SkeletonUtils.js'
]) if (!names.includes(file)) throw new Error('缺少运行资源 ' + file);
NODE

# These generic Electron permissions are unused by this desktop pet.
for key in NSCameraUsageDescription NSMicrophoneUsageDescription NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription; do
  /usr/libexec/PlistBuddy -c "Delete :$key" "$app/Contents/Info.plist" 2>/dev/null || true
done
mkdir -p "$resources/Licenses"
cp node_modules/electron/dist/LICENSE "$resources/Licenses/Electron.txt"
cp node_modules/electron/dist/LICENSES.chromium.html "$resources/Licenses/"
cp node_modules/three/LICENSE "$resources/Licenses/Three.txt"
cp node_modules/koffi/LICENSE.txt "$resources/Licenses/Koffi.txt"
cp src/renderer/assets/pudding/LICENSE-ASSETS.md "$resources/Licenses/"
cp README.md "$resources/Licenses/Upstream.md"

sign_local() {
  /usr/bin/codesign --force --sign - --timestamp=none "$1"
}
# Sign the native modules and nested bundles inside out.
sign_local "$native/koffi/build/koffi/darwin_$arch/koffi.node"
sign_local "$native/system-loopback/prebuilds/darwin-$arch/libsystem_loopback.dylib"
while IFS= read -r -d '' file; do
  if /usr/bin/file -b "$file" | grep -q 'Mach-O'; then sign_local "$file"; fi
done < <(find "$frameworks" -type f \( -perm -111 -o -name '*.dylib' \) -print0)
while IFS= read -r -d '' bundle; do
  sign_local "$bundle"
done < <(find "$frameworks" -depth -type d \( -name '*.framework' -o -name '*.app' -o -name '*.xpc' \) -print0)
sign_local "$app"
codesign --verify --deep --strict --verbose=2 "$app"

stage="$(mktemp -d "${TMPDIR:-/tmp}/pidun-build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/image" "$stage/profile"
"$app/Contents/MacOS/提臀大师" --smoke --mute-audio --user-data-dir="$stage/profile" | tee "$stage/smoke.log"
grep -q '^SMOKE_OK ' "$stage/smoke.log"
ditto "$app" "$stage/image/提臀大师.app"
ln -s /Applications "$stage/image/Applications"
hdiutil create -volname "提臀大师" -format UDZO -fs HFS+ -srcfolder "$stage/image" "$stage/output.dmg"
hdiutil verify "$stage/output.dmg"
mv "$stage/output.dmg" "$dmg"
echo "构建完成 $app  $dmg"
