import { EventEmitter } from 'node:events';

const SAMPLE_HOP = 1024;
const ENV_SECONDS = 6;

/**
 * Windows 仅采集网易云进程树，其他平台保留系统混音，
 * 从低频谱通量估计当前 BGM 的 BPM 与拍点相位，供单音轨与节奏条卡点。
 * 不采集麦克风，不写入任何音频数据，只输出节拍元信息。
 */
export class BgmSync extends EventEmitter {
  constructor({ capture, pollMs = 40 }) {
    super();
    this.capture = capture;
    this.pollMs = pollMs;
    this.lb = null;
    this.timer = null;
    this.reset();
  }

  reset() {
    this.buffer = new Float32Array(0);
    this.lp = this.prevBass = this.energy = 0;
    this.env = [];
    this.beat = null;
    this.lastEmit = this.lastAudio = -Infinity;
  }

  start() {
    if (this.lb) return true;
    try {
      this.lb = new this.capture({ excludePid: process.pid });
    } catch (err) {
      this.emit('status', { supported: false, reason: err.status ?? 'init_failed', message: err.message });
      this.lb = null;
      return false;
    }
    this.emit('status', this.snapshot(true));
    this.timer = setInterval(() => this.poll(), this.pollMs);
    this.timer.unref?.();
    return true;
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    try { this.lb?.close(); } catch { /* 设备已释放 */ }
    this.lb = null;
    this.reset();
    this.emit('status', this.snapshot());
  }

  snapshot(supported = true) {
    const now = performance.now() / 1000;
    const beat = this.beat;
    const cycles = beat ? beat.phase + (now - beat.time) * beat.bpm / 60 : 0;
    return {
      supported,
      playing: Boolean(beat),
      bpm: beat?.bpm ?? 108,
      phase: cycles - Math.floor(cycles),
      confidence: beat?.confidence ?? 0,
      energy: Number(this.energy.toFixed(4)),
      source: process.platform === 'win32' ? 'netease' : 'bgm-loopback'
    };
  }

  poll() {
    if (!this.lb) return;
    if (this.pid !== this.lb.pid) {
      this.pid = this.lb.pid;
      this.reset();
      this.emit('status', this.snapshot());
    }
    const now = performance.now() / 1000;
    let pcm;
    try { pcm = this.lb.readF32(8192); } catch { this.stop(); return; }
    if (!pcm || pcm.length === 0) {
      if (this.env.length && now - this.lastAudio > .45) {
        this.reset();
        this.emit('status', this.snapshot());
      }
      return;
    }
    const merged = new Float32Array(this.buffer.length + pcm.length);
    merged.set(this.buffer);
    merged.set(pcm, this.buffer.length);
    this.buffer = merged;
    this.lastAudio = now;
    const hop = SAMPLE_HOP / this.lb.sampleRate;
    let t = now - this.buffer.length / this.lb.sampleRate;
    const last = this.env.at(-1)?.t;
    if (Math.abs(t - last) < .12) t = last + (t - last) * .04;
    while (this.buffer.length >= SAMPLE_HOP) {
      let bass = 0, rms = 0;
      for (let i = 0; i < SAMPLE_HOP; i++) {
        const x = this.buffer[i];
        this.lp += 0.055 * (x - this.lp); // 低通强调底鼓/贝斯
        bass += this.lp * this.lp;
        rms += x * x;
      }
      bass /= SAMPLE_HOP;
      rms /= SAMPLE_HOP;
      const flux = Math.max(0, bass - this.prevBass);
      this.prevBass = bass;
      t += hop;
      this.env.push({ t, value: flux });
      this.energy = Math.sqrt(rms);
      this.buffer = this.buffer.subarray(SAMPLE_HOP);
    }
    const cutoff = now - ENV_SECONDS;
    while (this.env.length && this.env[0].t < cutoff) this.env.shift();
    if (now - this.lastEmit < .115) return;
    this.lastEmit = now;
    this.beat = fitBeat(this.env, this.beat?.bpm);
    this.emit('status', this.snapshot());
  }
}

// Fit a beat grid to onset times relative to the latest frame, avoiding
// phase jumps when a small tempo change is multiplied by system uptime.
export function fitBeat(frames, previous = 108) {
  if (frames.length < 60) return null;
  const mean = frames.reduce((sum, p) => sum + p.value, 0) / frames.length;
  const peaks = [];
  for (let i = 1; i < frames.length - 1; i++) {
    const p = frames[i];
    if (p.value <= Math.max(1e-8, mean * 2) || p.value < frames[i-1].value || p.value <= frames[i+1].value) continue;
    const last = peaks.at(-1);
    if (last && p.t - last.t < .13) {
      if (p.value > last.value) peaks[peaks.length-1] = p;
    } else peaks.push(p);
  }
  if (peaks.length < 4 || peaks.at(-1).t - peaks[0].t < 1.25) return null;
  const time = frames.at(-1).t;
  if (time - peaks.at(-1).t > 1.4) return null;
  const onsetRate = 60 * (peaks.length - 1) / (peaks.at(-1).t - peaks[0].t);
  let best = 0, beat;
  for (let bpm = 60; bpm <= 180; bpm++) {
    let x = 0, y = 0, sum = 0;
    for (const p of peaks) {
      const angle = (time - p.t) * Math.PI * bpm / 30;
      const weight = Math.sqrt(Math.min(p.value / mean, 24));
      x += Math.cos(angle) * weight;
      y += Math.sin(angle) * weight;
      sum += weight;
    }
    const confidence = Math.hypot(x,y) / sum;
    const score = confidence * Math.min(1, onsetRate * 1.3 / bpm) * (Math.abs(previous - bpm) <= 3 ? 1.04 : 1) * (bpm >= 85 && bpm <= 145 ? 1.04 : 1);
    if (score > best) {
      best = score;
      beat = { bpm, confidence, time, phase: (Math.atan2(y,x) / (2*Math.PI) + 1) % 1 };
    }
  }
  return beat?.confidence >= .45 ? beat : null;
}
