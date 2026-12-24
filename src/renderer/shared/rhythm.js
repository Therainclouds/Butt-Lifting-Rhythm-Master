import { patterns } from './patterns.js';
import { getAudioContext, playBeat, playActionCue } from './audio.js';

export const RHYTHM_DURATION = 60;
export const DEFAULT_BPM = 108;

// 单拍模式每 13 轮在第 4 轮插入 2 拍深呼气放松；108 BPM 下 60s = 108 拍 = 52 次「夹住」+ 56 拍放松

export function buildChart(bpm = DEFAULT_BPM, duration = RHYTHM_DURATION, pattern = patterns[0]) {
  const beatDur = 60 / bpm;
  const totalBeats = Math.floor(duration / beatDur + 1e-9);
  const segments = [];
  let beat = 0, cycle = 0;

  while (beat < totalBeats) {
    const remaining = totalBeats - beat;
    if (remaining < 2) {
      // 末尾只剩 1 拍时并入上一段放松，绝不出现孤立提臀或连续同相
      const last = segments[segments.length - 1];
      if (last) {
        last.end = totalBeats * beatDur;
        last.beats += remaining;
        last.relaxBeats = (last.relaxBeats || 0) + remaining;
        last.tail = true;
      }
      break;
    }
    const length = pattern.lengths[cycle % pattern.lengths.length];
    const liftBeats = Math.min(length, Math.floor(remaining / 2));
    const breath = pattern.breathEvery && remaining > 2 && cycle % pattern.breathEvery === 3;
    const relaxBeats = breath ? 2 : liftBeats;
    const start = beat * beatDur;
    const liftEnd = (beat + liftBeats) * beatDur;
    const end = (beat + liftBeats + relaxBeats) * beatDur;
    cycle++;
    segments.push({
      start, end: liftEnd, phase: 'lift', label: '夹住', cycle,
      beats: liftBeats, hint: '坐稳夹紧臀部 ' + liftBeats + ' 拍，自然呼吸'
    });
    segments.push({
      start: liftEnd, end, phase: 'relax', label: '放松', cycle,
      beats: relaxBeats, relaxBeats, breath,
      hint: breath ? '松开臀部，深呼气放松' : '松开臀部，自然呼气'
    });
    beat += liftBeats + relaxBeats;
  }

  // 鼓点网格：底鼓 1/3 拍、军鼓 2/4 拍，每 4 小节一次重音
  const beats = [];
  for (let i = 0; i < totalBeats; i++) {
    const inBar = i % 4;
    beats.push({
      index: i,
      time: i * beatDur,
      kind: inBar === 0 || inBar === 2 ? 'kick' : 'snare',
      accent: i % 16 === 0,
      bar: Math.floor(i / 4)
    });
  }

  // 单轨音符长度跟随夹住拍数
  const notes = [];
  let id = 0;
  for (const seg of segments) {
    if (seg.phase === 'lift') {
      notes.push({
        id: id++, time: seg.start, endTime: seg.end, beats: seg.beats,
        cycle: seg.cycle, phase: 'lift', label: '夹住', accent: seg.cycle % 4 === 1
      });
    }
  }
  return { segments, beats, notes, beatDur, totalBeats, duration: totalBeats * beatDur };
}

export function segmentAt(segments, elapsed) {
  return segments.find(s => elapsed >= s.start && elapsed < s.end) || segments[segments.length - 1];
}

/** 1 分钟定拍引擎：内置 Web Audio 鼓点或电脑 BGM 拍点共同驱动画面与动作提示。 */
function validBeat(status) {
  return status?.playing === true && Number.isFinite(status.confidence) && status.confidence >= .3
    && Number.isFinite(status.bpm) && status.bpm >= 59 && status.bpm <= 180
    && Number.isFinite(status.phase) && status.phase >= 0 && status.phase < 1;
}

export class RhythmEngine {
  constructor({ config, pattern = patterns[0], presenter = false, startedAt = Date.now(), bgmStatus = null, onBpmChange, onFrame, onComplete }) {
    this.config = config;
    this.pattern = pattern;
    this.presenter = presenter;
    this.startedAt = Number.isFinite(startedAt) ? startedAt : Date.now();
    this.duration = config.durationSeconds || RHYTHM_DURATION;
    this.effectiveBpm = config.audioMode === 'bgm-sync' && validBeat(bgmStatus) ? bgmStatus.bpm : (config.bpm || DEFAULT_BPM);
    this.chart = buildChart(this.effectiveBpm, this.duration, this.pattern);
    this.onBpmChange = onBpmChange;
    this.onFrame = onFrame;
    this.onComplete = onComplete;
    this.running = false;
    this.paused = false;
    this.ctx = null;
    this.audioStart = 0;
    this.nextBeat = 0;
    this.scheduler = null;
    this.raf = null;
    this.lastSegment = null;
    this.lastBeatIndex = -1;
    this.pausedElapsed = 0;
    this.bgmStatus = bgmStatus;
    this.bgmLocked = false;
    this.pendingBpm = null;
    this.chartOffset = 0;
    this.phaseOffset = 0;
    this.targetOffset = 0;
    this.lastClock = 0;
    this.lastReport = -Infinity;
    this.lastElapsed = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    if (!this.ctx && this.presenter && this.config.sound) {
      this.ctx = getAudioContext();
      if (this.ctx && this.config.audioMode !== 'bgm-sync') {
        this.audioStart = this.ctx.currentTime + 0.06;
        this.nextBeat = 0;
        this.scheduler = setInterval(() => this.schedule(), 25);
      }
    }
    let lastTs = performance.now();
    const tick = () => {
      if (!this.running || this.paused) return;
      const ts = performance.now();
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;
      const elapsed = this.elapsed() + this.chartOffset;
      const sessionTime = this.config.audioMode === 'bgm-sync' ? this.lastClock : elapsed;
      const beatIndex = Math.min(this.chart.beats.length - 1, Math.floor(elapsed / this.chart.beatDur));
      const beat = this.chart.beats[beatIndex];
      const newBeat = beatIndex !== this.lastBeatIndex;
      this.lastBeatIndex = beatIndex;
      const seg = segmentAt(this.chart.segments, elapsed);
      // The follow mode keeps its visual clock when it falls back to the built-in beat.
      if (newBeat && this.ctx && this.config.audioMode === 'bgm-sync' && !this.bgmLocked && sessionTime < this.duration) {
        const when = this.ctx.currentTime;
        const volume = this.config.volume ?? 0.7;
        playBeat(this.ctx, when, beatIndex, this.chart.beatDur, volume);
        if (seg !== this.lastSegment) playActionCue(this.ctx, when, seg.phase, volume, seg.breath);
      }
      this.lastSegment = seg;
      this.onFrame?.({
        elapsed, dt,
        remaining: Math.max(0, this.duration - sessionTime),
        progress: Math.min(1, sessionTime / this.duration),
        beatIndex, beat, newBeat,
        beatPulse: Math.max(0, 1 - (elapsed % this.chart.beatDur) / this.chart.beatDur),
        segment: seg,
        bpm: Math.round(this.effectiveBpm),
        audioMode: this.config.audioMode,
        bgmLocked: this.bgmLocked,
        bgmPlaying: Boolean(this.bgmStatus?.playing),
        chart: this.chart
      });
      if (sessionTime >= this.duration) {
        this.stop();
        this.onComplete?.();
        return;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  setTempo(bpm, elapsed) {
    if (bpm === this.effectiveBpm) return;
    // Preserve the fractional beat under the judge line. Only future beats change speed.
    const beat = (elapsed + this.chartOffset) / this.chart.beatDur;
    this.chartOffset = beat * 60 / bpm - elapsed;
    this.effectiveBpm = bpm;
    this.chart = buildChart(bpm, this.duration + this.chartOffset, this.pattern);
    this.onBpmChange?.(bpm);
  }

  updateBgm(status) {
    this.bgmStatus = status;
    if (this.config.audioMode !== 'bgm-sync' || this.paused) return;
    if (!validBeat(status)) {
      this.pendingBpm = null;
      return;
    }
    const now = Date.now();
    const elapsed = this.elapsed();
    if (this.duration - elapsed < 4) return;
    const bpm = status.bpm;
    const delta = Math.abs(bpm - this.effectiveBpm);
    if (!this.bgmLocked || delta > 3) {
      const pending = this.pendingBpm;
      if (!pending || now - pending.last > 400 || Math.abs(bpm - pending.bpm) > 2) {
        this.pendingBpm = { bpm, since: now, last: now };
        return;
      }
      pending.last = now;
      // Require a longer stable run to replace a tempo already in use.
      if (now - pending.since < (this.bgmLocked ? 1200 : 600)) return;
      this.setTempo(bpm, elapsed);
      this.bgmLocked = true;
    }
    this.pendingBpm = null;
    this.lastReport = now;
    const error = status.phase - (elapsed + this.chartOffset) / this.chart.beatDur;
    this.targetOffset = this.phaseOffset + (error - Math.round(error)) * this.chart.beatDur;
  }

  elapsed() {
    if (this.paused) return this.pausedElapsed;
    let value;
    if (this.config.audioMode === 'bgm-sync') {
      const now = Date.now();
      const clock = Math.max(this.lastClock, (now - this.startedAt) / 1000);
      if (this.bgmLocked && this.duration - clock >= 4 && now - this.lastReport > 4000) {
        this.bgmLocked = false;
        this.targetOffset = 0;
        this.setTempo(this.config.bpm || DEFAULT_BPM, clock + this.phaseOffset);
      }
      // Interpolate between reports and ease back to wall time before the finish.
      const step = Math.max(0, clock - this.lastClock) * .08;
      this.lastClock = clock;
      const limit = Math.max(0, Math.min(.3, (this.duration - clock) * .08));
      const target = Math.max(-limit, Math.min(limit, this.targetOffset));
      this.phaseOffset += Math.max(-step, Math.min(step, target - this.phaseOffset));
      value = clock + this.phaseOffset;
    } else if (this.ctx && this.presenter && this.config.audioMode !== 'bgm-sync') value = Math.max(0, this.ctx.currentTime - this.audioStart);
    else value = (Date.now() - this.startedAt) / 1000;
    value = Math.max(this.lastElapsed, Math.min(this.duration, Math.max(0, value)));
    this.lastElapsed = value;
    return value;
  }

  /** 前瞻调度：画面与音频共享同一拍点，动作提示音与鼓点严格对齐。 */
  schedule() {
    if (!this.ctx || !this.running || this.paused) return;
    const ahead = this.ctx.currentTime + 0.12;
    while (this.nextBeat < this.chart.beats.length && this.audioStart + this.chart.beats[this.nextBeat].time < ahead) {
      const b = this.chart.beats[this.nextBeat];
      const when = this.audioStart + b.time;
      if (when >= this.ctx.currentTime - 0.02) {
        playBeat(this.ctx, when, b.index, this.chart.beatDur, this.config.volume ?? 0.7);
        const seg = this.chart.segments.find(s => Math.abs(s.start - b.time) < 1e-6);
        if (seg) playActionCue(this.ctx, when, seg.phase, this.config.volume ?? 0.7, seg.breath);
      }
      this.nextBeat++;
    }
  }

  pause() {
    if (!this.running || this.paused) return;
    this.pausedElapsed = this.elapsed();
    this.paused = true;
    if (this.scheduler) { clearInterval(this.scheduler); this.scheduler = null; }
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = null; }
  }

  resume() {
    if (!this.running || !this.paused) return;
    this.paused = false;
    if (this.ctx && this.presenter && this.config.audioMode !== 'bgm-sync') {
      this.audioStart = this.ctx.currentTime - this.pausedElapsed;
      this.nextBeat = this.chart.beats.findIndex(b => b.time >= this.pausedElapsed - 0.01);
      if (this.nextBeat < 0) this.nextBeat = this.chart.beats.length;
      this.scheduler = setInterval(() => this.schedule(), 25);
    } else {
      const clock = this.config.audioMode === 'bgm-sync' ? this.lastClock : this.pausedElapsed;
      this.startedAt = Date.now() - clock * 1000;
      if (this.bgmLocked) this.lastReport = Date.now();
      this.targetOffset = 0;
      this.pendingBpm = null;
    }
    this.running = false;
    this.start();
  }

  stop() {
    this.running = false;
    this.paused = false;
    if (this.scheduler) { clearInterval(this.scheduler); this.scheduler = null; }
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = null; }
  }
}
