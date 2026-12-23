import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import loopback from 'loopback-capture';

// Capture only the CloudMusic process tree. Never switch to the default device.
export class NetEaseLoopback {
  constructor() {
    this.sampleRate = 48000;
    this.pcm = new Float32Array(0);
    this.capture = new loopback.LoopbackCapture();
    this.pid = 0;
    const script = [
      `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) {`,
      ' $p = Get-Process -Name cloudmusic -ErrorAction SilentlyContinue | Sort-Object StartTime | Select-Object -First 1',
      ' [int]$p.Id',
      ' Start-Sleep -Milliseconds 1000',
      '}'
    ].join('\n');
    this.monitor = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script],
      { windowsHide: true, stdio: ['ignore','pipe','ignore'] });
    this.monitor.on('error', () => this.close());
    createInterface({ input: this.monitor.stdout }).on('line', line => {
      if (!this.monitor) return;
      const pid = Number(line);
      if (!Number.isInteger(pid) || pid < 0) return;
      if (pid !== this.pid || this.capture.lastError) {
        this.disconnect();
        if (pid) this.connect(pid);
      }
    });
  }

  connect(pid) {
    this.capture.start(pid, chunk => {
      if (this.pid !== pid) return;
      const size = chunk.length / 4;
      const keep = Math.min(this.pcm.length, Math.max(0, 8192 - size));
      const samples = new Float32Array(keep + size);
      samples.set(this.pcm.subarray(this.pcm.length - keep));
      for (let i = 0; i < size; i++) {
        samples[keep + i] = (chunk.readInt16LE(i * 4) + chunk.readInt16LE(i * 4 + 2)) / 65536;
      }
      this.pcm = samples;
    });
    this.pid = pid;
  }

  readF32() {
    const samples = this.pcm;
    this.pcm = new Float32Array(0);
    return samples;
  }

  close() {
    this.monitor?.kill();
    this.monitor = null;
    this.disconnect();
  }

  disconnect() {
    if (!this.pid) return;
    this.pid = 0;
    this.pcm = new Float32Array(0);
    this.capture.stop();
  }
}
