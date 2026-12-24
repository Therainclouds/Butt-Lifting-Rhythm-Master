export const DEFAULT_CONFIG = Object.freeze({
  timer: {
    workMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    longBreakEvery: 4,
    autoStartNext: false
  },
  reminder: {
    nudgeEveryMinutes: 10,
    intervalMinutes: 60,
    snoozeMinutes: 5,
    sound: true,
    volume: 0.55,
    voice: false,
    dnd: false,
    quietHoursEnabled: false,
    quietStart: '22:00',
    quietEnd: '08:00',
    clickThrough: false,
    autoStartRhythmOnWorkEnd: false,
    openAtLogin: false
  },
  rhythm: {
    bpm: 108,
    durationSeconds: 60,
    audioMode: process.platform === 'win32' ? 'bgm-sync' : 'internal',
    sound: true,
    voice: false,
    volume: 0.7
  },
  pet: {
    visible: true,
    scale: 100,
    x: null,
    y: null
  },
  activity: {},
  stats: {
    date: '',
    completedWorkSessions: 0,
    nudges: 0,
    rhythmSessions: 0,
    exerciseSeconds: 0
  }
});

export const LIMITS = Object.freeze({
  workMinutes: [1, 120],
  shortBreakMinutes: [1, 30],
  longBreakMinutes: [1, 60],
  longBreakEvery: [2, 8],
  nudgeEveryMinutes: [0, 60],
  bpm: [80, 140],
  volume: [0, 1]
});
