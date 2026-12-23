import * as THREE from 'three';
import { GLTFLoader } from '../../../node_modules/three/examples/jsm/loaders/GLTFLoader.js';

export async function loadPidun() {
  const url = new URL('../../../assets/pidun/pidun-C-motion.glb', import.meta.url);
  const { scene, animations } = await new GLTFLoader().loadAsync(url.href);
  const mixer = new THREE.AnimationMixer(scene);
  const actions = Object.fromEntries(animations.map(clip => [clip.name, mixer.clipAction(clip)]));
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '屁墩');
  const camera = new THREE.OrthographicCamera(-.59, .59, .59, -.59, .01, 10);
  const key = new THREE.DirectionalLight(0xfff1df, 2.1);
  key.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight(0xffdfbd, 2.5);
  rim.position.set(-2, 3, -3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xffe1d2, 1.85), key, rim);

  let mode, action, start, timer;
  function play(next) {
    action?.stop();
    action = next.reset().play();
    start = performance.now();
  }
  function draw(time) {
    mixer.setTime(time);
    renderer.render(scene, camera);
  }
  function tick() {
    clearTimeout(timer);
    if (document.hidden || mode === 'rhythm') return;
    const time = (performance.now() - start) / 1000;
    if (action === actions.Poke && time >= action.getClip().duration) play(actions.Idle);
    draw((performance.now() - start) / 1000);
    timer = setTimeout(tick, 1000 / (action === actions.Poke ? 60 : 15));
  }
  document.addEventListener('visibilitychange', tick);
  return {
    mount(next) {
      if (mode === next) return;
      mode = next;
      const training = mode === 'rhythm';
      const host = document.getElementById(training ? 'rhythm-pet' : mode === 'invite' ? 'invite-cat' : 'cat-host');
      host.append(canvas);
      const size = host.clientWidth;
      renderer.setSize(size, size, false);
      camera.position.set(training ? .38 : .2, training ? .95 : .78, training ? -4 : 4);
      camera.lookAt(0, training ? .52 : .46, 0);
      play(training ? actions.Rhythm108 : mode === 'invite' ? actions.Poke : actions.Idle);
      if (training) draw(0);
      tick();
    },
    poke() {
      if (mode === 'rhythm') return;
      play(actions.Poke);
      tick();
    },
    follow({ segment, elapsed }) {
      if (mode !== 'rhythm' || document.hidden) return;
      // Stretch the release across long breathing breaks without adding a squeeze.
      const progress = THREE.MathUtils.clamp((elapsed - segment.start) / (segment.end - segment.start), 0, 1);
      const beat = ((segment.cycle - 1) % 2) * 2 + Number(segment.phase === 'relax') + progress;
      draw(action.getClip().duration * beat / 4);
    }
  };
}
