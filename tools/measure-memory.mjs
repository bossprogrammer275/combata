// npm start first. Run one fresh browser per preset to avoid cross-run caches.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const hint = Number(process.env.GB || 4);
const scene = process.env.SCENE || 'test.json';
const frames = Number(process.env.FRAMES || 0);
const mib = bytes => Math.round(bytes / 1048576);
for (const quality of process.argv.length > 2 ? process.argv.slice(2) : ['balanced']) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: process.env.SOFTWARE === '1' ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] : [],
  });
  let timer;
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => { if (r.status() >= 400) console.warn(r.status(), r.url()); });
    page.on('console', m => { if (m.type() === 'error') console.warn(m.text()); });
    const system = await browser.newBrowserCDPSession();
    const cdp = await page.context().newCDPSession(page);
    // Linux proportional set size splits shared pages across their owners.
    // Includes browser services. Never add heap, image or buffer estimates to it.
    async function pss() {
      if (process.platform !== 'linux') return null;
      let kib = 0;
      for (const { id } of (await system.send('SystemInfo.getProcessInfo')).processInfo) {
        try {
          const rollup = readFileSync('/proc/' + id + '/smaps_rollup', 'utf8');
          kib += Number(rollup.match(/^Pss:\s+(\d+)/m)[1]);
        } catch (err) {
          if (err.code !== 'ENOENT') return null;
        }
      }
      return kib ? Math.round(kib / 1024) : null;
    }
    let peak = 0;
    timer = setInterval(async () => {
      const current = await pss().catch(() => null);
      if (current) peak = Math.max(peak, current);
    }, 300);
    await page.addInitScript(({ quality, hint }) => {
      if (hint) Object.defineProperty(navigator, 'deviceMemory', { value: hint });
      localStorage.setItem('sc_has_launched', '1');
      if (quality !== 'default') localStorage.setItem('sc_profile_v1', JSON.stringify({ settings: { quality } }));
    }, { quality, hint });
    await page.goto((process.env.BASE || 'http://localhost:3000/') + '?autostart=1&name=TEST&scene=' + encodeURIComponent(scene));
    await page.waitForFunction(() => window.__game?.state === 'playing', null, { timeout: 150000 });
    await page.evaluate(async () => {
      const game = window.__game;
      game.renderer.setAnimationLoop(null);
      await game.player.char.weaponReady;
      for (let i = 0; i < 5; i++) game.tickPlaying(1 / 60);
    });
    for (const fleet of [false, true]) {
      const stats = await page.evaluate(async fleet => {
        const g = window.__game;
        const { CAR_MODELS } = await import('/js/vehicles.js');
        const kinds = Object.keys(CAR_MODELS);
        const cars = g.vehicles.vehicles;
        if (fleet) {
          const { x, z } = g.world.startPoint;
          for (const [i, kind] of kinds.entries()) {
            if (!cars.some(car => car.kind === kind)) {
              const car = await g.vehicles.spawn({ kind, x: x + (i - 1) * 10, z: z + 12, ry: 0 });
              if (!car) throw g.vehicles.lastSpawnError || Error(kind);
            }
          }
          g.camera.position.set(x + 6, 20, z + 50);
          g.camera.lookAt(x + 6, 1, z + 10);
          // Force an upload even for vehicles parked outside the group shot.
          const camera = g.camera.clone();
          for (const car of cars) {
            camera.position.copy(car.root.position);
            camera.position.y += 6;
            camera.position.z += 12;
            camera.lookAt(car.root.position);
            g.renderer.render(g.scene, camera);
          }
        }
        // The worker starts when a vehicle first crosses the threshold.
        // Measure after it settles, not partway through model preparation.
        g.renderFrame(1 / 60);
        const start = performance.now();
        while (cars.some(c => c.distant && c.lodParts?.some(({level}) => level.pending))) {
          if (performance.now() - start > 30000) throw Error('Distant vehicle preparation timed out');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        // Count the entire frame including shadow, refraction and post passes.
        const info = g.renderer.info;
        info.autoReset = false;
        info.reset();
        g.renderFrame(1 / 30);
        info.autoReset = true;
        g.renderer.getContext().finish();
        const images = new Set();
        let bytes = 0;
        g.scene.traverse(node => {
          for (const mat of [].concat(node.material || [])) {
            for (const value of Object.values(mat)) {
              const image = value?.isTexture && value.image;
              if (!image?.width || images.has(image)) continue;
              images.add(image);
              bytes += image.width * image.height * 4;
            }
          }
        });
        return {
          preset: g.graphicsQuality, kinds, vehicles: cars.map(c => c.kind), rgbaMiB: Math.round(bytes / 1048576),
          ...g.renderer.info.memory, ...g.renderer.info.render, streaming: g.world.getStreamingStats(),
          complete: g.world.testWorldAssetReport?.complete,
        };
      }, fleet);
      if (fleet) for (const kind of stats.kinds) assert.ok(stats.vehicles.includes(kind), kind);
      if (scene === 'test.json') assert.equal(stats.complete, true);
      await page.waitForTimeout(1500);
      await cdp.send('HeapProfiler.collectGarbage');
      const heap = await cdp.send('Runtime.getHeapUsage');
      console.log(JSON.stringify({ scene, quality, hint, fleet, ...stats, heapMiB: mib(heap.usedSize),
        backingMiB: mib(heap.backingStorageSize), browserPssMiB: await pss(), peakPssMiB: peak || null }));
    }
    if (frames > 0) {
      const timing = await page.evaluate(async count => {
        const g = window.__game;
        const samples = [];
        const info = g.renderer.info;
        info.autoReset = false;
        let draws = 0, triangles = 0;
        const next = () => new Promise(resolve => requestAnimationFrame(resolve));
        // Keep every vehicle in the same group shot. Exercise adaptation,
        // then measure delivered frame intervals including presentation.
        let last = await next();
        for (let i = -10; i < count; i++) {
          const now = await next();
          const dt = (now - last) / 1000;
          last = now;
          g._updateDynamicResolution(dt);
          info.reset();
          g.renderFrame(dt);
          if (i >= 0) {
            samples.push(dt * 1000);
            draws += info.render.calls;
            triangles += info.render.triangles;
          }
        }
        samples.sort((a, b) => a - b);
        const percentile = p => Math.round(samples[Math.ceil(samples.length * p) - 1] * 10) / 10;
        return {
          renderer: g._graphicsCapabilities.renderer, frames: samples.length,
          fps: Math.round(10000 * samples.length / samples.reduce((a,b) => a+b, 0)) / 10,
          medianMs: percentile(0.5), p95Ms: percentile(0.95),
          size: [g.renderer.domElement.width, g.renderer.domElement.height],
          shadowFallback: g._shadowFallbackActive, postProcessing: window.__graphics.postProcessing,
          meanDrawCalls: Math.round(draws / count), meanTriangles: Math.round(triangles / count),
        };
      }, frames);
      console.log(JSON.stringify({ scene, quality, timing }));
    }
    assert.deepEqual(errors, []);
  } finally {
    clearInterval(timer);
    await browser.close();
  }
}
