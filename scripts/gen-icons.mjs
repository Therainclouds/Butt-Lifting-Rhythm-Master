import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'assets');
mkdirSync(outDir, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ]);
}
function ellipse(x, y, cx, cy, rx, ry) {
  return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
}
function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = 2;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const x = (px + (sx + 0.5) / ss) / size;
        const y = (py + (sy + 0.5) / ss) / size;
        const body = Math.min(
          ellipse(x, y, 0.36, 0.62, 0.26, 0.25),
          ellipse(x, y, 0.64, 0.62, 0.26, 0.25),
          ellipse(x, y, 0.50, 0.50, 0.26, 0.22)
        );
        let cr = 0, cg = 0, cb = 0, ca = 0;
        if (body <= 1) {
          cr = 255; cg = 158; cb = 125; ca = 255;
          if (body > 0.86) { cr = 232; cg = 111; cb = 92; }
          if (ellipse(x, y, 0.30, 0.45, 0.08, 0.05) < 1) { cr = 255; cg = 206; cb = 186; }
          if (ellipse(x, y, 0.38, 0.57, 0.035, 0.045) < 1 ||
              ellipse(x, y, 0.62, 0.57, 0.035, 0.045) < 1) { cr = 74; cg = 45; cb = 48; }
          if (ellipse(x, y, 0.27, 0.67, 0.05, 0.03) < 1 ||
              ellipse(x, y, 0.73, 0.67, 0.05, 0.03) < 1) { cr = 255; cg = 112; cb = 122; }
          if (Math.abs(x - 0.5) < 0.045 && Math.abs(y - 0.675) < 0.012) { cr = 74; cg = 45; cb = 48; }
        }
        if (ellipse(x, y, 0.50, 0.20, 0.24, 0.08) < 1 &&
            y < 0.22 && Math.abs(x - 0.5) < 0.24) {
          cr = 255; cg = 214; cb = 102;
        }
        if (ca) { r += cr; g += cg; b += cb; a += ca; }
      }
      const n = ss * ss;
      const i = (py * size + px) * 4;
      buf[i] = Math.round(r / n); buf[i + 1] = Math.round(g / n);
      buf[i + 2] = Math.round(b / n); buf[i + 3] = Math.round(a / n);
    }
  }
  return encodePNG(size, buf);
}
// Render the original design at each native Mac resolution.
if (process.argv.includes('--mac')) {
  const dir = mkdtempSync(join(tmpdir(), 'pidun-icon-'));
  const set = join(dir, 'AppIcon.iconset');
  try {
    mkdirSync(set);
    for (const size of [16, 32, 128, 256, 512]) {
      writeFileSync(join(set, `icon_${size}x${size}.png`), render(size));
      writeFileSync(join(set, `icon_${size}x${size}@2x.png`), render(2 * size));
    }
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', set, '-o', join(outDir, 'icon.icns')]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(0);
}
const png256 = render(256);
const png64 = render(64);
const png32 = render(32);
writeFileSync(join(outDir, 'icon.png'), png256);
writeFileSync(join(outDir, 'tray.png'), png32);
// ICO with embedded PNG payload (64x64)
const icoImages = [[64, png64], [256, png256]];
const icoHeader = Buffer.alloc(6 + 16 * icoImages.length);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(icoImages.length, 4);
let imageOffset = icoHeader.length;
for (const [index, [size, png]] of icoImages.entries()) {
  const entry = 6 + index * 16;
  icoHeader[entry] = icoHeader[entry + 1] = size % 256;
  icoHeader.writeUInt16LE(1, entry + 4);
  icoHeader.writeUInt16LE(32, entry + 6);
  icoHeader.writeUInt32LE(png.length, entry + 8);
  icoHeader.writeUInt32LE(imageOffset, entry + 12);
  imageOffset += png.length;
}
writeFileSync(join(outDir, 'icon.ico'), Buffer.concat([icoHeader, ...icoImages.map(([, png]) => png)]));
console.log('Generated assets/icon.png, assets/tray.png, assets/icon.ico');
