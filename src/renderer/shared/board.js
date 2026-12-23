export class RhythmBoard {
  constructor(root) {
    this.root = root;
    this.root.innerHTML = '';
    this.lane = document.createElement('div');
    this.lane.className = 'track-lane';
    this.judge = document.createElement('div');
    this.judge.className = 'judge-line';
    this.relaxPill = document.createElement('div');
    this.relaxPill.className = 'relax-pill';
    this.relaxPill.textContent = '放松';
    this.root.append(this.lane, this.judge, this.relaxPill);
    this.items = [];
    this.chart = null;
    this.beatFlash = 0;
  }

  setChart(chart) {
    this.chart = chart;
    this.lane.innerHTML = '';
    this.items = chart.notes.map((note) => {
      const el = document.createElement('div');
      el.className = 'note-lift';
      el.textContent = '夹住 · ' + note.beats + ' 拍';
      this.lane.appendChild(el);
      return { el, note };
    });
  }

  onBeat(beat) {
    this.beatFlash = beat ? (beat.accent ? 1 : 0.65) : 0;
    this.root.classList.remove('beat-pulse');
    void this.root.offsetWidth;
    this.root.classList.add('beat-pulse');
  }

  render(elapsed) {
    if (!this.chart) return;
    const h = this.root.clientHeight || 250;
    const judgeY = Math.round(h * 0.64);
    const beatDur = this.chart.beatDur;
    const lookaheadSec = 2.4 * beatDur;
    const pxPerSec = judgeY / lookaheadSec;
    const noteH = Math.max(22, beatDur * pxPerSec * 0.76);

    let active = false;
    for (const item of this.items) {
      const dt = item.note.time - elapsed;
      if (dt > lookaheadSec + 0.25 || elapsed >= item.note.endTime) {
        item.el.style.display = 'none';
        continue;
      }
      const holding = elapsed >= item.note.time;
      if (holding) active = true;
      item.el.style.display = 'flex';
      item.el.style.height = (noteH + (item.note.beats - 1) * beatDur * pxPerSec).toFixed(1) + 'px';
      const top = judgeY - Math.max(0, dt) * pxPerSec - (item.note.beats - 1) * beatDur * pxPerSec - noteH / 2;
      item.el.style.transform = 'translateY(' + top.toFixed(1) + 'px)';
      item.el.classList.toggle('hit', holding);
      item.el.classList.toggle('accent', Boolean(item.note.accent));
    }
    this.judge.style.top = judgeY + 'px';
    this.relaxPill.style.top = (judgeY + noteH / 2 + 8) + 'px';
    this.root.classList.toggle('is-lift', active);
    this.root.classList.toggle('is-relax', !active);
    this.root.style.setProperty('--beat-flash', String(this.beatFlash));
  }

  destroy() {
    this.root.innerHTML = '';
    this.items = [];
    this.chart = null;
  }
}
