import { EventEmitter } from 'node:events';

const ACK_WINDOW_MS = 20_000;
const ESCALATE_AFTER_MS = 20_000;
const SNOOZE_MS = 5 * 60_000;

/** 判断当前是否落在静音时段（支持跨午夜，如 22:00 - 08:00）。 */
export function inQuietHours(now, start, end) {
  const parse = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const cur = now.getHours() * 60 + now.getMinutes();
  const a = parse(start), b = parse(end);
  return a <= b ? (cur >= a && cur < b) : (cur >= a || cur < b);
}

/**
 * 提醒策略层：决定「什么时候以什么强度提醒」，并统一施加免打扰/静音时段/稍后提醒。
 * 原则：明显但不抢焦点、不弹模态框、同一事件最多升级一次。
 */
export class ReminderPolicy extends EventEmitter {
  constructor(config, { now = () => Date.now() } = {}) {
    super();
    this.config = config;
    this.now = now;
    this.snoozedUntil = {};
    this.pending = null;
    this.escalateTimer = null;
    this.expireTimer = null;
  }
  updateConfig(config) { this.config = config; }

  isSuppressed(kind) {
    const r = this.config.reminder;
    if (r.dnd) return 'dnd';
    if (r.quietHoursEnabled && inQuietHours(new Date(this.now()), r.quietStart, r.quietEnd)) return 'quietHours';
    if (this.snoozedUntil[kind] && this.now() < this.snoozedUntil[kind]) return 'snoozed';
    return null;
  }

  snooze(kind, minutes = 5) {
    this.snoozedUntil[kind] = this.now() + (minutes * 60_000 || SNOOZE_MS);
    this.dismiss();
  }

  clearSnooze(kind) {
    if (kind) delete this.snoozedUntil[kind]; else this.snoozedUntil = {};
  }

  /** 触发一次提醒。kind: 'nudge' | 'workEnd' | 'breakEnd' | 'sleepCatchUp' */
  trigger(kind, payload = {}) {
    const reason = this.isSuppressed(kind);
    if (reason) {
      this.emit('suppressed', { kind, reason, payload });
      return false;
    }
    this.dismiss();
    const cue = {
      kind,
      level: kind === 'workEnd' ? 'high' : 'normal',
      at: this.now(),
      payload,
      escalated: false
    };
    this.pending = cue;
    this.emit('cue', cue);

    this.escalateTimer = setTimeout(() => {
      if (this.pending !== cue) return;
      cue.escalated = true;
      this.emit('escalate', cue);
    }, ESCALATE_AFTER_MS);
    this.escalateTimer.unref?.();

    this.expireTimer = setTimeout(() => {
      if (this.pending === cue) this.dismiss();
    }, ACK_WINDOW_MS + 25_000);
    this.expireTimer.unref?.();
    return true;
  }

  acknowledge(kind) {
    if (this.pending && (!kind || this.pending.kind === kind)) this.dismiss();
  }

  dismiss() {
    if (this.escalateTimer) { clearTimeout(this.escalateTimer); this.escalateTimer = null; }
    if (this.expireTimer) { clearTimeout(this.expireTimer); this.expireTimer = null; }
    this.pending = null;
    this.emit('dismiss');
  }
  dispose() { this.dismiss(); this.removeAllListeners(); }
}
