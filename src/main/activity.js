const MINUTE = 60_000;
const AWAY_MS = 5 * MINUTE;

export class ActivityClock {
  constructor(now = Date.now()) {
    this.reset(now);
  }

  reset(now) {
    this.since = now;
    this.nextCue = null;
    this.snoozed = false;
    this.retried = false;
  }

  snooze(now, minutes) {
    this.nextCue = now + minutes * MINUTE;
    this.snoozed = true;
    this.retried = false;
  }

  update(now, { intervalMinutes, snoozeMinutes, idleSeconds, awaySince, muted, training }) {
    const away = awaySince !== null || idleSeconds * 1000 >= AWAY_MS;
    if (away) {
      this.awayFrom ??= awaySince ?? now - idleSeconds * 1000;
    } else if (this.awayFrom != null) {
      const elapsed = now - this.awayFrom;
      if (elapsed >= AWAY_MS) this.reset(now);
      else {
        const paused = now - Math.max(this.awayFrom, this.since);
        this.since += paused;
        if (this.nextCue !== null) this.nextCue += paused;
      }
      this.awayFrom = null;
    }
    const interval = intervalMinutes * MINUTE;
    const remainingMs = Math.max(0, Math.min(interval, this.since + interval - (this.awayFrom ?? now)));
    const due = remainingMs === 0;
    let cue = false;
    if (due && !away && !muted && !training && !this.retried && now >= (this.nextCue ?? 0)) {
      cue = true;
      if (this.nextCue !== null && !this.snoozed) this.retried = true;
      this.nextCue = now + 10_000 + snoozeMinutes * MINUTE;
      this.snoozed = false;
    }
    return { remainingMs, progress: 1 - remainingMs / interval, due, away, muted, cue };
  }
}
