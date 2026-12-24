import { parentPort, workerData } from 'node:worker_threads';
import { BgmSync } from './audio-sync.js';

if (workerData?.probe) {
  // Test both native libraries in the packaged worker without opening a tap.
  const { abiVersion, backendName } = await import('system-loopback');
  parentPort.postMessage({ abi: abiVersion(), backend: backendName() });
} else {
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
}
