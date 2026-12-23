import { fitBeat, BgmSync } from '../src/main/audio-sync.js';
import { patterns, pickPattern } from '../src/renderer/shared/patterns.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeConfig, ConfigStore } from '../src/main/config.js';
import { DEFAULT_CONFIG } from '../src/main/defaults.js';
import { PomodoroTimer, PHASES } from '../src/main/timer.js';
import { ReminderPolicy, inQuietHours } from '../src/main/reminders.js';
import { buildChart, segmentAt, RhythmEngine } from '../src/renderer/shared/rhythm.js';
import { buildTrackData } from '../src/renderer/shared/tracks.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('配置裁剪与默认值', () => {
  const cfg = sanitizeConfig({ timer: { workMinutes: 999, shortBreakMinutes: -3 }, reminder: { quietStart: '99:99' }, rhythm: { bpm: 40, durationSeconds: 120 } });
  assert.equal(cfg.timer.workMinutes, 120);
  assert.equal(cfg.timer.shortBreakMinutes, 1);
  assert.equal(cfg.reminder.quietStart, DEFAULT_CONFIG.reminder.quietStart);
  assert.equal(cfg.rhythm.bpm, 80);
  assert.equal(cfg.rhythm.durationSeconds, 60);
});

test('配置持久化与统计按天重置', () => {
  const dir = mkdtempSync(join(tmpdir(), 'blrm-'));
  try {
    const store = new ConfigStore(join(dir, 'config.json'));
    store.patch({ timer: { workMinutes: 30 } });
    assert.equal(new ConfigStore(join(dir, 'config.json')).get().timer.workMinutes, 30);
    store.addStats({ nudges: 3 });
    assert.equal(store.get().stats.nudges, 3);
    store.patch({ stats: { date: '2000-01-01', nudges: 9 } });
    store.addStats({ nudges: 1 });
    assert.equal(store.get().stats.nudges, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('番茄钟无漂移计时 + 微提醒 + 长休息周期', () => {
  let now = 1_000_000;
  const cfg = sanitizeConfig({ timer: { workMinutes: 2, shortBreakMinutes: 1, longBreakEvery: 2 }, reminder: { nudgeEveryMinutes: 1 } });
  const timer = new PomodoroTimer(cfg, { now: () => now });
  const nudges = [];
  const phases = [];
  timer.on('nudge', (e) => nudges.push(e));
  timer.on('phaseChange', (e) => phases.push(e));
  timer.start();
  now += 59_999; timer.tick();
  assert.equal(nudges.length, 0);
  now += 1; timer.tick();
  assert.equal(nudges.length, 1);
  // 粗粒度跳跃仍能精确落在阶段终点
  now += 60_001; timer.tick();
  assert.equal(phases.length, 1);
  assert.equal(phases[0].from, PHASES.WORK);
  assert.equal(phases[0].to, PHASES.SHORT_BREAK);
  assert.equal(timer.snapshot().completedWorkSessions, 1);
  assert.equal(timer.snapshot().remainingMs, 60_000);

  timer.skip(); // 短休 → 工作（手动切换后保持暂停，由用户决定是否开始）
  assert.equal(timer.snapshot().phase, PHASES.WORK);
  assert.equal(timer.snapshot().running, false);
  timer.start();
  now += 120_000; timer.tick();
  assert.equal(timer.snapshot().phase, PHASES.LONG_BREAK);
  assert.equal(timer.snapshot().completedWorkSessions, 2);
  assert.equal(phases.length, 3);
  timer.dispose();
});

test('暂停不消耗微提醒节奏且休眠只收敛一个阶段', () => {
  let now = 500_000;
  const cfg = sanitizeConfig({ timer: { workMinutes: 2 }, reminder: { nudgeEveryMinutes: 1 } });
  const timer = new PomodoroTimer(cfg, { now: () => now });
  const sleeps = [];
  timer.on('sleepCatchUp', (e) => sleeps.push(e));
  timer.start();
  now += 30_000; timer.pause();
  assert.equal(timer.snapshot().remainingMs, 90_000);
  now += 10 * 60_000; timer.start();
  assert.equal(timer.snapshot().remainingMs, 90_000);
  now += 30 * 60_000; timer.tick(); // 模拟未收到 suspend 的事件
  assert.equal(sleeps.length, 1);
  assert.equal(timer.snapshot().running, false);
  assert.equal(timer.snapshot().phase, PHASES.SHORT_BREAK);
  timer.dispose();
});

test('提醒抑制：免打扰 / 静音时段 / 稍后提醒', () => {
  let now = new Date('2026-12-23T23:30:00').getTime();
  const cfg = sanitizeConfig({ reminder: { quietHoursEnabled: true, quietStart: '22:00', quietEnd: '08:00' } });
  const policy = new ReminderPolicy(cfg, { now: () => now });
  assert.equal(inQuietHours(new Date(now), '22:00', '08:00'), true);
  assert.equal(inQuietHours(new Date('2026-12-23T12:00:00'), '22:00', '08:00'), false);
  assert.equal(policy.trigger('nudge'), false);
  policy.updateConfig(sanitizeConfig({ reminder: { quietHoursEnabled: false } }));
  assert.equal(policy.trigger('workEnd'), true);
  policy.dispose();
  const p2 = new ReminderPolicy(sanitizeConfig({}), { now: () => now });
  p2.snooze('workEnd', 5);
  assert.equal(p2.trigger('workEnd'), false);
  now += 5 * 60_000 + 1;
  assert.equal(p2.trigger('workEnd'), true);
  p2.dispose();
});

test('108 BPM 单轨谱面：夹住/放松严格交替、整拍卡点、约 52 次', () => {
  const bpm = 108, beatDur = 60 / bpm;
  const chart = buildChart(bpm, 60);
  const data = buildTrackData(bpm, 60);
  assert.equal(chart.totalBeats, 108);
  assert.equal(chart.beats.length, 108);
  assert.equal(chart.beats.filter(b => b.kind === 'kick').length, 54);
  assert.equal(chart.beats.filter(b => b.kind === 'snare').length, 54);
  assert.ok(chart.beats.some(b => b.accent));
  assert.equal(data.notes.length, chart.notes.length);
  assert.equal(chart.notes.length, 52, '1 分钟约 52 次夹住');
  assert.equal(chart.segments[0].start, 0);
  assert.ok(Math.abs(chart.segments.at(-1).end - 60) < 1e-6);
  for (let i = 1; i < chart.segments.length; i++) {
    assert.equal(chart.segments[i].start, chart.segments[i - 1].end);
    assert.notEqual(chart.segments[i].phase, chart.segments[i - 1].phase, '不允许连续提臀或连续放松');
  }
  assert.equal(chart.segments[0].phase, 'lift');
  assert.equal(chart.segments.at(-1).phase, 'relax', '结尾必须为放松');
  assert.ok(chart.segments.some(s => s.phase === 'relax' && s.breath), '应有深呼气长放松');
  for (const s of chart.segments) {
    assert.ok(Math.abs(s.start / beatDur - Math.round(s.start / beatDur)) < 1e-6, '段落起点须落在整拍');
    assert.ok(Math.abs(s.end / beatDur - Math.round(s.end / beatDur)) < 1e-6, '段落终点须落在整拍');
    if (s.phase === 'lift') assert.equal(s.label, '夹住');
    else assert.equal(s.label, '放松');
  }
  assert.ok(chart.notes.every(n => Math.abs((n.endTime - n.time) - beatDur) < 1e-9));
  assert.equal(segmentAt(chart.segments, 0.3).phase, 'lift');
  assert.equal(segmentAt(chart.segments, 0.8).phase, 'relax');
  assert.equal(segmentAt(chart.segments, 59.5).phase, 'relax');
  for (const b of [80, 96, 120, 140]) {
    const c = buildChart(b, 60);
    assert.equal(c.beats.length, b);
    assert.equal(c.segments.at(-1).phase, 'relax');
    assert.ok(c.segments.every(s => s.end <= 60 + 1e-6));
    for (let i = 1; i < c.segments.length; i++) {
      assert.notEqual(c.segments[i].phase, c.segments[i - 1].phase);
    }
  }
});

test('三种随机节奏不连抽，变速后维持整拍和放松收尾', () => {
  assert.deepEqual(patterns.map(p => buildChart(108, 60, p).notes.length), [52, 27, 41]);
  for (const pattern of patterns) {
    for (let bpm = 80; bpm <= 140; bpm++) {
      const next = pickPattern(pattern);
      assert.ok(patterns.includes(next) && next !== pattern);
      const { segments, notes } = buildChart(bpm, 60, pattern);
      assert.equal(segments.at(-1).phase, 'relax');
      assert.equal(segments.reduce((sum, s) => sum + s.beats, 0), bpm);
      assert.ok(segments.every((s, i) => s.start === (segments[i-1]?.end ?? 0) && s.phase === (i%2 ? 'relax' : 'lift')));
      assert.deepEqual(notes.slice(0, pattern.lengths.length).map(n => n.beats), pattern.lengths);
    }
  }
});

test('电脑音频回报间逐帧前进，丢包不停顿，短暂抖动不重建谱面', () => {
  const now = Date.now;
  let time = 100000;
  Date.now = () => time;
  try {
    const engine = new RhythmEngine({ config: { audioMode: 'bgm-sync', bpm: 120 } });
    const chart = engine.chart;
    let prev = 0;
    for (let i = 0; i < 150; i++) {
      if (i % 6 === 0 && i < 90) {
        engine.updateBgm({ playing: true, confidence: i === 30 ? .1 : .9, bpm: i === 48 ? 160 : 120, phase: (i / 30 + .12) % 1 });
      }
      time += 1000 / 60;
      const dt = engine.elapsed() - prev;
      assert.ok(dt > .014 && dt < .020, '帧间隔 ' + dt);
      prev = engine.elapsed();
      assert.equal(engine.chart, chart);
    }
    for (let i = 0; i < 8; i++) {
      time += 120;
      engine.updateBgm({ playing: true, confidence: .9, bpm: 105, phase: .25 });
    }
    assert.equal(engine.effectiveBpm, 105);
    time = 160000;
    assert.equal(engine.elapsed(), 60);
  } finally { Date.now = now; }
});

test('跟拍短暂丢失不闪回，持续变速和长静音回退均不跳拍', () => {
  const now = Date.now;
  const raf = globalThis.requestAnimationFrame;
  let time = 100000, tick, lock = false, changes = 0, lastBeat = 0, jump = 0;
  Date.now = () => time;
  globalThis.requestAnimationFrame = fn => { tick = fn; return 1; };
  try {
    const engine = new RhythmEngine({
      config: { audioMode: 'bgm-sync', bpm: 108 },
      onFrame(frame) {
        if (lock !== frame.bgmLocked) { lock = frame.bgmLocked; changes++; }
        const beat = frame.elapsed / frame.chart.beatDur;
        assert.ok(beat >= lastBeat - 1e-7, '轨道倒退');
        jump = Math.max(jump, beat - lastBeat);
        lastBeat = beat;
      }
    });
    engine.start();
    for (let i = 0; i < 600; i++) {
      if (i % 3 === 0 && i < 450) {
        const bpm = i < 360 ? 84 : 125;
        engine.updateBgm({ playing: i % 60 < 42, bpm, phase: (i * .04 * bpm / 60) % 1, confidence: .9 });
      }
      tick();
      if (i === 0) assert.equal(lock, false);
      if (i === 350) assert.equal(engine.effectiveBpm, 84);
      if (i === 440) assert.equal(engine.effectiveBpm, 125);
      time += 40;
    }
    assert.equal(changes, 2);
    assert.equal(engine.effectiveBpm, 108);
    assert.ok(jump < .13, '换速跳拍');
  } finally {
    Date.now = now;
    if (raf) globalThis.requestAnimationFrame = raf;
    else delete globalThis.requestAnimationFrame;
  }
});

test('74 BPM 缺失相位或收到非法拍点时，训练仍能正常计时结束', () => {
  const now = Date.now;
  let t = 100000;
  Date.now = () => t;
  try {
    const cfg = { audioMode: 'bgm-sync', bpm: 108 };
    const report = { playing: true, confidence: .9, bpm: 74, phase: .25 };
    const engine = new RhythmEngine({ config: cfg, bgmStatus: report });
    assert.equal(engine.chart.notes.length, 35);
    for (const phase of [undefined, NaN, Infinity, null, -1, .25]) {
      engine.updateBgm({ ...report, phase });
      t += 120;
      assert.ok(Number.isFinite(engine.elapsed()));
    }
    const invalid = new RhythmEngine({ config: cfg, bgmStatus: { ...report, bpm: NaN } });
    assert.equal(invalid.effectiveBpm, 108);
    t = 160000;
    assert.equal(engine.elapsed(), 60);
  } finally { Date.now = now; }
});

test('进程音频分析可启动，模拟 48kHz 鼓点得到有效相位', () => {
  class PulseSource {
    sampleRate = 48000;
    index = 0;
    readF32() {
      const sample = new Float32Array(1024);
      sample.fill(this.index++ % 26 === 0 ? .5 : .01);
      return sample;
    }
    close() {}
  }
  const clock = globalThis.performance;
  let time = 0;
  globalThis.performance = { now: () => time };
  const sync = new BgmSync({ capture: PulseSource });
  assert.ok(sync.start());
  try {
    for (let i = 0; i < 150; i++) {
      time += 1024 / 48;
      sync.poll();
    }
    const status = sync.snapshot();
    assert.ok(status.playing && status.phase >= 0 && status.phase < 1);
    assert.equal(status.bpm, 108);
  } finally { sync.stop(); globalThis.performance = clock; }
});

test('实时鼓点区分单倍和倍速，静音不锁定', () => {
  for (const bpm of [60, 74, 90, 108, 120, 140, 170]) {
    const frames = Array.from({ length: 280 }, (_, i) => {
      const t = i * 1024 / 48000;
      return { t, value: (t * bpm / 60) % 1 < 1024 / 48000 * bpm / 60 ? 1 : 0 };
    });
    assert.ok(Math.abs(fitBeat(frames).bpm - bpm) <= 1, 'BPM ' + bpm);
  }
  assert.equal(fitBeat(Array.from({length: 280}, (_,i) => ({t: i*.02, value: 0}))), null);
});

test('全部 JS 源文件语法检查', () => {
  const files = [
    'src/main/index.js', 'src/main/config.js', 'src/main/timer.js',
    'src/main/reminders.js', 'src/main/tray.js', 'src/main/defaults.js', 'src/main/audio-sync.js', 'src/main/audio-worker.js', 'src/main/netease.js',
    'src/preload/preload.cjs', 'src/renderer/shared/audio.js',
    'src/renderer/shared/rhythm.js', 'src/renderer/shared/tracks.js', 'src/renderer/shared/board.js',
    'src/renderer/pet/pet.js',
    'src/renderer/panel/panel.js', 'scripts/gen-icons.mjs'
  ];
  for (const f of files) {
    assert.ok(existsSync(join(root, f)), '缺少文件: ' + f);
    execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'pipe' });
  }
  for (const asset of ['assets/icon.png', 'assets/icon.ico', 'assets/tray.png']) {
    assert.ok(existsSync(join(root, asset)), '缺少资源: ' + asset);
  }
  assert.equal(readFileSync(join(root, 'assets/icon.png')).subarray(1, 4).toString(), 'PNG');
  for (const asset of [
    'src/renderer/assets/pudding/pudding.svg',
    'src/renderer/assets/pudding/pudding.css',
    'src/renderer/assets/pudding/pudding.js',
    'src/renderer/assets/pudding/LICENSE-ASSETS.md'
  ]) assert.ok(existsSync(join(root, asset)), '缺少开源素材: ' + asset);
});

let passed = 0;
for (const { name, fn } of tests) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (err) { console.error('FAIL  ' + name, err); process.exitCode = 1; }
}
console.log(`\n${passed}/${tests.length} 项检查通过`);