import { EventEmitter } from 'node:events';

export const PHASES = Object.freeze({ WORK: 'work', SHORT_BREAK: 'shortBreak', LONG_BREAK: 'longBreak' });

const TICK_MS = 250;
const SLEEP_GRACE_MS = 5000;

/**
 * 番茄钟状态机。
 * 唯一时间真相为 endAt（绝对 epoch ms），不使用 setInterval 累减，
 * 因此窗口节流、后台降频、系统休眠都不会造成累计漂移。
 */
export class PomodoroTimer extends EventEmitter {
  constructor(config, { now = () => Date.now(), tickMs = TICK_MS } = {}) {
    super();
    this.now = now;
    this.tickMs = tickMs;
    this.config = config;
    this.phase = PHASES.WORK;
    this.running = false;
    this.endAt = null;
    this.remainingMs = this.durationFor(PHASES.WORK);
    this.durationMs = this.remainingMs;
    this.completedWorkSessions = 0;
    this.nextNudgeAt = null;
    this.pausedAt = null;
    this.interval = null;
    this.sleepReconciled = false;
  }

  durationFor(phase) {
    const t = this.config.timer;
    const minutes = phase === PHASES.WORK ? t.workMinutes
      : phase === PHASES.SHORT_BREAK ? t.shortBreakMinutes : t.longBreakMinutes;
    return Math.round(minutes * 60_000);
  }

  snapshot() {
    const remainingMs = this.running && this.endAt !== null
      ? Math.max(0, this.endAt - this.now()) : this.remainingMs;
    return {
      phase: this.phase,
      running: this.running,
      remainingMs,
      durationMs: this.durationMs,
      completedWorkSessions: this.completedWorkSessions,
      longBreakEvery: this.config.timer.longBreakEvery,
      nextNudgeAt: this.nextNudgeAt,
      progress: this.durationMs > 0 ? 1 - remainingMs / this.durationMs : 0
    };
  }

  start() {
    if (this.running) return this.snapshot();
    const now = this.now();
    const wasPaused = this.pausedAt !== null;
    if (this.remainingMs <= 0) this.remainingMs = this.durationFor(this.phase);
    const intervalMs = this.config.reminder.nudgeEveryMinutes * 60_000;
    if (this.phase === PHASES.WORK && intervalMs > 0) {
      if (this.nextNudgeAt === null) this.nextNudgeAt = now + intervalMs;
      else if (wasPaused) this.nextNudgeAt += now - this.pausedAt;
    }
    this.pausedAt = null;
    this.endAt = now + this.remainingMs;
    this.running = true;
    this.sleepReconciled = false;
    this.ensureTicking();
    this.emit('state', this.snapshot());
    return this.snapshot();
  }

  pause() {
    if (!this.running) return this.snapshot();
    const now = this.now();
    this.remainingMs = Math.max(0, this.endAt - now);
    this.endAt = null;
    this.running = false;
    this.pausedAt = now;
    this.stopTicking();
    this.emit('state', this.snapshot());
    return this.snapshot();
  }

  toggle() { return this.running ? this.pause() : this.start(); }

  /** 手动跳过当前阶段：不记为完成，仅切换阶段。 */
  skip() { return this.advance({ manual: true, completed: false }); }

  /** 重设当前阶段到完整时长，并回到待机。 */
  reset() {
    this.stopTicking();
    this.running = false;
    this.endAt = null;
    this.pausedAt = null;
    this.nextNudgeAt = null;
    this.durationMs = this.durationFor(this.phase);
    this.remainingMs = this.durationMs;
    this.emit('state', this.snapshot());
    return this.snapshot();
  }

  /** 选择阶段（用于面板手动切到短休/长休/工作）。 */
  switchPhase(phase) {
    if (!Object.values(PHASES).includes(phase)) return this.snapshot();
    this.phase = phase;
    return this.reset();
  }

  /** 配置更新只影响之后的阶段，避免正在计的时突然跳变。 */
  updateConfig(config) {
    this.config = config;
    if (!this.running && this.remainingMs === this.durationMs) {
      this.durationMs = this.durationFor(this.phase);
      this.remainingMs = this.durationMs;
    }
    this.emit('state', this.snapshot());
  }

  ensureTicking() {
    if (this.interval) return;
    this.interval = setInterval(() => this.tick(), this.tickMs);
    this.interval.unref?.();
  }
  stopTicking() {
    if (this.interval) { clearInterval(this.interval); this.interval = null; }
  }
  dispose() { this.stopTicking(); this.removeAllListeners(); }

  tick() {
    if (!this.running || this.endAt === null) return;
    const now = this.now();
    if (now < this.endAt) {
      this.emitNudges(now);
      this.emit('tick', this.snapshot());
      return;
    }

    // 超过结束时间：若是休眠/挂起造成的长时间跳变，只推进一个阶段并暂停，避免静默连跳多轮
    const overdue = now - this.endAt;
    if (overdue > SLEEP_GRACE_MS && !this.sleepReconciled) {
      this.sleepReconciled = true;
      this.emit('sleepCatchUp', { overdueMs: overdue, at: now });
      this.advance({ manual: false, completed: this.phase === PHASES.WORK, afterSleep: true });
      this.pause();
      return;
    }
    this.emit('tick', this.snapshot());
    this.advance({ manual: false, completed: this.phase === PHASES.WORK, afterSleep: false });
  }

  emitNudges(now) {
    const intervalMs = this.config.reminder.nudgeEveryMinutes * 60_000;
    if (this.phase !== PHASES.WORK || intervalMs <= 0) return;
    if (this.nextNudgeAt === null) this.nextNudgeAt = (this.endAt - this.durationMs) + intervalMs;
    if (now < this.nextNudgeAt) return;
    // 休眠或卡顿跨越多个间隔时，只发一次提醒，并把下一次对齐到未来刻度
    let fired = 0;
    while (now >= this.nextNudgeAt && this.nextNudgeAt < this.endAt - 5000 && fired < 1) {
      fired++;
      this.emit('nudge', { at: now, remainingMs: Math.max(0, this.endAt - now) });
    }
    while (now >= this.nextNudgeAt) this.nextNudgeAt += intervalMs;
  }

  advance({ manual = false, completed = false, afterSleep = false } = {}) {
    const from = this.phase;
    if (completed) this.completedWorkSessions += 1;
    const to = from === PHASES.WORK
      ? (this.completedWorkSessions > 0 && this.completedWorkSessions % this.config.timer.longBreakEvery === 0
          ? PHASES.LONG_BREAK : PHASES.SHORT_BREAK)
      : PHASES.WORK;

    const now = this.now();
    const auto = this.config.timer.autoStartNext && !manual && !afterSleep;
    this.phase = to;
    this.durationMs = this.durationFor(to);
    this.remainingMs = this.durationMs;
    this.endAt = auto ? now + this.durationMs : null;
    this.running = auto;
    this.pausedAt = null;
    this.sleepReconciled = false;
    this.nextNudgeAt = null;
    if (auto) this.ensureTicking(); else this.stopTicking();

    this.emit('phaseChange', {
      from, to, manual, completed, afterSleep,
      completedWorkSessions: this.completedWorkSessions
    });
    this.emit('state', this.snapshot());
    return this.snapshot();
  }
}
