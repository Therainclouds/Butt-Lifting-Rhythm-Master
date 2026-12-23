let sharedCtx = null;
let noiseBuffer = null;

export function getAudioContext() {
  if (!sharedCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    sharedCtx = new Ctx();
  }
  if (sharedCtx.state === 'suspended') sharedCtx.resume().catch(() => {});
  return sharedCtx;
}

function getNoise(ctx) {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
  const len = Math.floor(ctx.sampleRate * 0.35);
  noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return noiseBuffer;
}

function tone(ctx, when, freq, duration, volume, type = 'sine', endFreq = null) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, when + duration);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), when + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(when);
  osc.stop(when + duration + 0.02);
}

function noiseHit(ctx, when, duration, volume, filterType, freq) {
  const src = ctx.createBufferSource();
  src.buffer = getNoise(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.value = freq;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.max(0.0002, volume), when);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(when);
  src.stop(when + duration + 0.02);
}

/** 底鼓 1/3 拍 + 军鼓 2/4 拍 + 八分踩镲，作为稳定卡点时钟。 */
export function playBeat(ctx, when, beatIndex, beatDur, volume = 0.7) {
  const v = Math.min(0.42, volume * 0.46);
  const inBar = beatIndex % 4;
  if (inBar === 0 || inBar === 2) {
    tone(ctx, when, 150, 0.15, v * 0.8, 'sine', 46);
  }
  if (inBar === 1 || inBar === 3) {
    noiseHit(ctx, when, 0.095, v * 0.44, 'bandpass', 1800);
    tone(ctx, when, 195, 0.05, v * 0.16, 'triangle', 120);
  }
  noiseHit(ctx, when, 0.025, v * 0.18, 'highpass', 7800);
  noiseHit(ctx, when + beatDur / 2, 0.02, v * 0.1, 'highpass', 8600);
}

/** 动作提示音：夹住 = 明亮钢琴短音，放松 = 柔和低音呼气。 */
export function playActionCue(ctx, when, phase, volume = 0.7, breath = false) {
  const v = Math.min(0.36, volume * 0.42);
  if (phase === 'lift') {
    tone(ctx, when, 783.99, 0.13, v * 0.7, 'triangle');
    tone(ctx, when, 1567.98, 0.08, v * 0.18, 'sine');
  } else if (breath) {
    tone(ctx, when, 392, 0.24, v * 0.32, 'sine');
  } else {
    tone(ctx, when, 523.25, 0.08, v * 0.16, 'sine');
  }
}

/** 提醒提示音（柔和、短促，不刺耳） */
export function playChime(kind, volume = 0.55) {
  const ctx = getAudioContext();
  if (!ctx || volume <= 0) return;
  const now = ctx.currentTime + 0.02;
  const v = Math.min(0.45, volume * 0.4);
  if (kind === 'nudge') {
    tone(ctx, now, 659.25, 0.18, v, 'sine');
    tone(ctx, now + 0.14, 880, 0.26, v, 'sine');
  } else if (kind === 'workEnd') {
    [523.25, 659.25, 783.99].forEach((f, i) => tone(ctx, now + i * 0.11, f, 0.32, v, 'triangle'));
  } else if (kind === 'escalate') {
    tone(ctx, now, 783.99, 0.16, v * 1.25, 'sine');
    tone(ctx, now + 0.16, 987.77, 0.24, v * 1.25, 'sine');
  } else if (kind === 'complete') {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(ctx, now + i * 0.08, f, 0.3, v, 'triangle'));
  } else {
    tone(ctx, now, 587.33, 0.24, v * 0.8, 'sine');
  }
}

export function speak(text, enabled) {
  if (!enabled || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 1.05;
    u.volume = 0.8;
    window.speechSynthesis.speak(u);
  } catch { /* 无语音引擎时静默降级 */ }
}
