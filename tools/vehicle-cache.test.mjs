import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
const origin = 'https://combata.test';
const model = origin + '/data/models/cars/car/scene.gltf';

function startWorker(fetch, open) {
  const events = {};
  const self = {
    location: { origin }, registration: { scope: origin + '/' },
    addEventListener(name, handler) { events[name] = handler; },
  };
  runInNewContext(source, { self, caches: { open }, fetch, URL, Request });
  return {
    get(url, headers) {
      let result;
      events.fetch({
        request: new Request(url, { headers }),
        respondWith(response) { result = response; },
      });
      return result;
    },
    prefetch() {
      let result;
      events.message({
        data: { type: 'PREFETCH_VEHICLE_ASSETS', urls: [model] },
        waitUntil(work) { result = work; },
      });
      return result;
    },
  };
}

test('storage errors never turn a successful vehicle response into a failed load', async () => {
  const fail = async () => { throw new Error('storage unavailable'); };
  for (const open of [fail, async () => ({ match: fail }), async () => ({ match() {}, put: fail })]) {
    const worker = startWorker(async () => new Response('vehicle bytes'), open);
    assert.equal(await (await worker.get(model)).text(), 'vehicle bytes');
  }
});

test('prefetch and the loader share a download with independently readable bodies', async () => {
  const calls = [];
  const cache = new Map();
  const document = JSON.stringify({ images: [{ uri: 'paint.png' }] });
  const worker = startWorker(async request => {
    calls.push(request.url);
    return new Response(request.url === model ? document : 'paint');
  }, async () => ({
    match: request => cache.get(request.url)?.clone(),
    put: (request, response) => cache.set(request.url, response),
  }));
  const pending = worker.prefetch();
  assert.equal(await (await worker.get(model)).text(), document);
  await pending;
  const image = new URL('paint.png', model).href;
  assert.equal(await (await worker.get(image)).text(), 'paint');
  assert.deepEqual(calls, [model, image]);
  assert.equal(worker.get(model, { Range: 'bytes=1-2' }), undefined);
});

test('failed network requests and 404s can be retried', async () => {
  let attempt = 0;
  const worker = startWorker(async () => {
    if (++attempt === 1) throw new Error('offline');
    return new Response('', { status: attempt === 2 ? 404 : 200 });
  }, async () => ({ match() {} }));
  await assert.rejects(worker.get(model), /offline/);
  assert.equal((await worker.get(model)).status, 404);
  assert.equal((await worker.get(model)).status, 200);
});
