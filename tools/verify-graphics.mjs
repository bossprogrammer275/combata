// Run npm start first. This is a rendering regression check, not an FPS test.
// Simulated device hints and frame intervals exercise all quality transitions.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const presets = process.argv.length > 2 ? process.argv.slice(2) : ['ultra-low', 'low', 'balanced', 'medium', 'high', 'ultra'];
try {
  for (const quality of presets) {
    const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    page.on('response', r => { if (r.status() >= 400) failures.push(r.status() + ' ' + r.url()); });
    page.on('console', m => { if (m.type() === 'error' || /couldn.t load texture/i.test(m.text())) failures.push(m.text()); });
    await page.addInitScript(quality => {
      localStorage.setItem('sc_has_launched', '1');
      localStorage.setItem('sc_profile_v1', JSON.stringify({ settings: { quality } }));
      const gb = ['ultra', 'high'].includes(quality) ? 8 : 4;
      Object.defineProperty(navigator, 'deviceMemory', { value: gb });
      if (quality === 'ultra') {
        // SwiftShader is excluded by the production Ultra capability gate.
        const read = WebGL2RenderingContext.prototype.getParameter;
        WebGL2RenderingContext.prototype.getParameter = function(key) {
          return key === 37446 ? 'simulated GeForce for Ultra coverage' : read.call(this, key);
        };
      }
    }, quality);
    await page.goto((process.env.BASE || 'http://localhost:3000/') + '?autostart=1&name=TEST');
    await page.waitForFunction(() => window.__game?.state === 'playing', null, { timeout: 120000 });
    const result = await page.evaluate(async shots => {
      const g = window.__game;
      const r = g.renderer;
      r.setAnimationLoop(null);
      await g.player.char.weaponReady;
      for (let i = 0; i < 5; i++) g.tickPlaying(1 / 60);
      r.info.autoReset = false;
      const frames = [];
      function measure(count, dt) {
        for (let i = 0; i < count; i++) g._updateDynamicResolution(dt);
        r.info.reset();
        g.renderFrame(1 / 30);
        const { calls, triangles } = r.info.render;
        frames.push({
          calls, triangles, scale: g.renderScale, effects: window.__graphics.postProcessing,
          shadows: r.shadowMap.enabled, error: r.getContext().getError(),
        });
      }
      // A CPU-only renderer starts Balanced with shadows paused.
      // Allow two recovery stages before testing steady 30 FPS.
      for (let i = 0; i < 1200; i++) g._updateDynamicResolution(1 / 60);
      measure(120, 1 / 30);
      measure(150, 1 / 10);
      // Ultra Low needs fourteen 5-second recovery windows at the minimum scale.
      measure(4800, 1 / 60);
      const car = g.vehicles.vehicles[0];
      const missing = [];
      for (const root of [g.player.char.root, car.root]) root.traverse(node => {
        for (const mat of [].concat(node.material || [])) {
          for (const [key, value] of Object.entries(mat)) {
            if (value?.isTexture && !value.isRenderTargetTexture && !value.image?.width) missing.push([node.name, key]);
          }
        }
      });
      // Only the batch meshes should draw, with exactly the original
      // number of indices/vertices in total.
      const hub = g.world.group.children.find(child => child.userData.worldKit?.id === 'ilorin-innovation-hub');
      let originalCount = 0, batchCount = 0;
      hub.traverse(node => {
        if (!node.isMesh) return;
        const count = (node.geometry.index || node.geometry.attributes.position).count;
        if (node.layers.mask === 0) originalCount += count;
        if (node.name === 'static-detail-batch') batchCount += count;
      });
      if (!batchCount || originalCount !== batchCount) throw Error('Building geometry mismatch');
      const broadside = (obj, dx, dy, dz) => {
        g.camera.position.copy(obj.position);
        g.camera.position.x += dx;
        g.camera.position.y += dy;
        g.camera.position.z += dz;
        g.camera.lookAt(obj.position.x, obj.position.y + dy * 0.55, obj.position.z);
      };
      broadside(hub, 4, 11, 42);
      function draw() {
        r.info.reset();
        g.renderFrame(1 / 30);
        const canvas = r.domElement;
        return { calls: r.info.render.calls, screenshot: shots ? canvas.toDataURL('image/jpeg', 0.93) : null };
      }
      const building = draw();
      broadside(car.root, 4, 2, 4);
      const vehicle = draw();
      return { frames, vehicle, building, missing, quality: g.graphicsQuality, error: r.getContext().getError() };
    }, !!process.env.SHOTS);
    if (process.env.SHOTS) {
      await mkdir(process.env.SHOTS, { recursive: true });
      for (const name of ['vehicle', 'building']) {
        const url = result[name].screenshot;
        await writeFile(process.env.SHOTS + '/' + quality + '-' + name + '.jpg', Buffer.from(url.split(',')[1], 'base64'));
        delete result[name].screenshot;
      }
    }
    console.log(JSON.stringify(result));
    assert.equal(result.quality, quality);
    assert.deepEqual(result.missing, []);
    assert.deepEqual(failures, []);
    assert.equal(result.error, 0);
    const [normal, slow, recovered] = result.frames;
    for (const frame of result.frames) assert.ok(frame.triangles > 0 && frame.error === 0);
    assert.equal(normal.scale, 1);
    assert.equal(slow.shadows, false);
    assert.ok(slow.scale < 1);
    assert.equal(recovered.scale, 1);
    assert.equal(recovered.shadows, normal.shadows);
    assert.equal(recovered.effects, normal.effects);
    if (quality === 'ultra') {
      assert.match(normal.effects, /GTAO/);
      assert.equal(slow.effects, 'paused');
      assert.ok(slow.calls < normal.calls);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
