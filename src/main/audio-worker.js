import { parentPort } from 'node:worker_threads';
import { BgmSync } from './audio-sync.js';

const capture = process.platform === 'win32'
  ? (await import('./netease.js')).NetEaseLoopback
  : (await import('system-loopback')).SystemLoopback;
const sync = new BgmSync({ capture });
sync.on('status', status => parentPort.postMessage(status));
parentPort.once('message', () => {
  sync.stop();
  parentPort.close();
});
sync.start();
