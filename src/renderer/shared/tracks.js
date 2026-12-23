import { buildChart, RHYTHM_DURATION, DEFAULT_BPM } from './rhythm.js';

/** 供控制面板预览的单轨谱面数据。 */
export function buildTrackData(bpm = DEFAULT_BPM, duration = RHYTHM_DURATION) {
  return { bpm, duration, ...buildChart(bpm, duration) };
}
