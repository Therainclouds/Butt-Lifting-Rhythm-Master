import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_CONFIG, LIMITS } from './defaults.js';

function clone(obj) { return JSON.parse(JSON.stringify(obj)); }
function clamp(value, [min, max], fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function timeString(value, fallback) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

/** 合并并裁剪外部输入，确保配置始终落在安全区间。 */
export function sanitizeConfig(input = {}) {
  const cfg = clone(DEFAULT_CONFIG);
  const t = input.timer || {};
  const r = input.reminder || {};
  const h = input.rhythm || {};
  const p = input.pet || {};
  const s = input.stats || {};

  cfg.timer.workMinutes = clamp(t.workMinutes, LIMITS.workMinutes, cfg.timer.workMinutes);
  cfg.timer.shortBreakMinutes = clamp(t.shortBreakMinutes, LIMITS.shortBreakMinutes, cfg.timer.shortBreakMinutes);
  cfg.timer.longBreakMinutes = clamp(t.longBreakMinutes, LIMITS.longBreakMinutes, cfg.timer.longBreakMinutes);
  cfg.timer.longBreakEvery = Math.round(clamp(t.longBreakEvery, LIMITS.longBreakEvery, cfg.timer.longBreakEvery));
  cfg.timer.autoStartNext = Boolean(t.autoStartNext);

  cfg.reminder.nudgeEveryMinutes = Math.round(clamp(r.nudgeEveryMinutes, LIMITS.nudgeEveryMinutes, cfg.reminder.nudgeEveryMinutes));
  cfg.reminder.intervalMinutes = Math.round(clamp(r.intervalMinutes ?? 60, [15, 120], 60));
  cfg.reminder.snoozeMinutes = Math.round(clamp(r.snoozeMinutes ?? 5, [1, 30], 5));
  cfg.reminder.sound = Boolean(r.sound ?? cfg.reminder.sound);
  cfg.reminder.volume = clamp(r.volume, LIMITS.volume, cfg.reminder.volume);
  cfg.reminder.voice = Boolean(r.voice);
  cfg.reminder.dnd = Boolean(r.dnd);
  cfg.reminder.quietHoursEnabled = Boolean(r.quietHoursEnabled);
  cfg.reminder.quietStart = timeString(r.quietStart, cfg.reminder.quietStart);
  cfg.reminder.quietEnd = timeString(r.quietEnd, cfg.reminder.quietEnd);
  cfg.reminder.clickThrough = Boolean(r.clickThrough);
  cfg.reminder.autoStartRhythmOnWorkEnd = Boolean(r.autoStartRhythmOnWorkEnd);
  cfg.reminder.openAtLogin = Boolean(r.openAtLogin);

  cfg.rhythm.bpm = Math.round(clamp(h.bpm, LIMITS.bpm, cfg.rhythm.bpm));
  cfg.rhythm.durationSeconds = 60; // 1 分钟节奏引导固定 60 秒
  cfg.rhythm.audioMode = ['internal', 'bgm-sync'].includes(h.audioMode) ? h.audioMode : cfg.rhythm.audioMode;
  cfg.rhythm.sound = Boolean(h.sound ?? cfg.rhythm.sound);
  cfg.rhythm.voice = Boolean(h.voice ?? cfg.rhythm.voice);
  cfg.rhythm.volume = clamp(h.volume, LIMITS.volume, cfg.rhythm.volume);

  cfg.pet.visible = p.visible !== false;
  cfg.pet.scale = Math.round(clamp(p.scale ?? 100, [75, 125], 100));
  cfg.pet.x = Number.isFinite(Number(p.x)) && p.x !== null ? Number(p.x) : null;
  cfg.pet.y = Number.isFinite(Number(p.y)) && p.y !== null ? Number(p.y) : null;

  cfg.stats.date = typeof s.date === 'string' ? s.date : '';
  cfg.stats.completedWorkSessions = Math.max(0, Math.floor(Number(s.completedWorkSessions) || 0));
  cfg.stats.nudges = Math.max(0, Math.floor(Number(s.nudges) || 0));
  cfg.stats.rhythmSessions = Math.max(0, Math.floor(Number(s.rhythmSessions) || 0));
  cfg.stats.exerciseSeconds = Math.max(0, Math.floor(Number(s.exerciseSeconds) || 0));
  for (const [date, day] of Object.entries(input.activity || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !day) continue;
    const count = key => Math.floor(clamp(day[key], [0, Number.MAX_SAFE_INTEGER], 0));
    cfg.activity[date] = { reminders: count('reminders'), active: count('active'), training: count('training'), seconds: count('seconds') };
  }
  return cfg;
}

export class ConfigStore extends EventEmitter {
  constructor(filePath) {
    super();
    this.filePath = filePath;
    this.data = this.load();
  }
  load() {
    try {
      if (existsSync(this.filePath)) {
        return sanitizeConfig(JSON.parse(readFileSync(this.filePath, 'utf8')));
      }
    } catch (err) {
      console.warn('[config] 读取失败，使用默认配置:', err.message);
    }
    return clone(DEFAULT_CONFIG);
  }
  get() { return clone(this.data); }
  patch(partial) {
    const merged = sanitizeConfig({
      ...this.data,
      ...partial,
      timer: { ...this.data.timer, ...(partial.timer || {}) },
      reminder: { ...this.data.reminder, ...(partial.reminder || {}) },
      rhythm: { ...this.data.rhythm, ...(partial.rhythm || {}) },
      pet: { ...this.data.pet, ...(partial.pet || {}) },
      stats: { ...this.data.stats, ...(partial.stats || {}) }
    });
    this.data = merged;
    this.save();
    this.emit('change', this.get());
    return this.get();
  }
  recordActivity(key, seconds = 0) {
    const date = new Date().toLocaleDateString('sv-SE');
    const day = { reminders: 0, active: 0, training: 0, seconds: 0, ...this.data.activity[date] };
    day[key]++;
    day.seconds += seconds;
    return this.patch({ activity: { ...this.data.activity, [date]: day } });
  }
  save() {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = this.filePath + '.tmp';
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('[config] 保存失败:', err.message);
    }
  }
}
