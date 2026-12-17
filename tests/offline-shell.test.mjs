import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://example.github.io/EduTrack/';
const SHELL_CACHE = 'edutrack-shell-v1';
const ASSET_CACHE = 'edutrack-assets-v1';

class MockResponse {
  constructor(body = '', options = {}) {
    this.body = body;
    this.ok = options.ok ?? true;
    this.status = options.status ?? 200;
  }
  async text() { return String(this.body); }
  async json() { return typeof this.body === 'string' ? JSON.parse(this.body) : this.body; }
  clone() { return new MockResponse(this.body, { ok: this.ok, status: this.status }); }
}

function createHarness({ fetchImpl, initialCaches = {} } = {}) {
  const listeners = new Map();
  const stores = new Map();
  for (const [name, entries] of Object.entries(initialCaches)) {
    stores.set(name, new Map(Object.entries(entries)));
  }

  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async match(request) {
          const key = typeof request === 'string' ? request : request.url;
          return store.get(key);
        },
        async put(request, response) {
          const key = typeof request === 'string' ? request : request.url;
          store.set(key, response);
        },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };

  const self = {
    registration: { scope: SCOPE },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener(name, callback) { listeners.set(name, callback); },
  };

  runInNewContext(source, {
    self,
    caches,
    fetch: fetchImpl || (async () => { throw new Error('unexpected network request'); }),
    URL,
    Response: { error: () => ({ networkError: true }) },
    console: { warn() {}, error() {}, log() {} },
  });

  return {
    stores,
    async dispatchFetch(request) {
      let responsePromise;
      const listener = listeners.get('fetch');
      assert.equal(typeof listener, 'function', 'fetch listener is registered');
      listener({ request, respondWith(value) { responsePromise = Promise.resolve(value); } });
      return responsePromise;
    },
    async dispatchMessage(event) {
      let pending;
      listeners.get('message')({
        ...event,
        waitUntil(value) { pending = Promise.resolve(value); },
      });
      if (pending) await pending;
    },
    async activate() {
      let pending;
      listeners.get('activate')({ waitUntil(value) { pending = Promise.resolve(value); } });
      if (pending) await pending;
    },
  };
}

test('offline navigation falls back to the cached application shell', async () => {
  const cachedShell = new MockResponse('<main>EduTrack cached</main>');
  const harness = createHarness({
    initialCaches: { [SHELL_CACHE]: { [SCOPE]: cachedShell } },
    fetchImpl: async () => { throw new Error('offline'); },
  });

  const response = await harness.dispatchFetch({
    method: 'GET',
    mode: 'navigate',
    destination: 'document',
    url: SCOPE,
  });

  assert.equal(await response.text(), '<main>EduTrack cached</main>');
});

test('offline same-origin assets are served from the asset cache', async () => {
  const assetUrl = new URL('assets/app.js', SCOPE).href;
  const harness = createHarness({
    initialCaches: { [ASSET_CACHE]: { [assetUrl]: new MockResponse('cached bundle') } },
    fetchImpl: async () => { throw new Error('offline'); },
  });

  const response = await harness.dispatchFetch({
    method: 'GET',
    mode: 'cors',
    destination: 'script',
    url: assetUrl,
  });

  assert.equal(await response.text(), 'cached bundle');
});

test('precache message stores the app shell and every manifest asset', async () => {
  const manifestUrl = new URL('edutrack-manifest.json', SCOPE).href;
  const assets = [
    new URL('assets/main.js', SCOPE).href,
    new URL('assets/main.css', SCOPE).href,
    new URL('assets/lazy-library.js', SCOPE).href,
    new URL('assets/cover.webp', SCOPE).href,
  ];
  const manifest = {
    main: { file: 'assets/main.js', css: ['assets/main.css'], assets: ['assets/cover.webp'] },
    library: { file: 'assets/lazy-library.js', isDynamicEntry: true },
  };
  const fetchCalls = [];
  const harness = createHarness({
    fetchImpl: async (url) => {
      fetchCalls.push(String(url));
      if (String(url) === SCOPE) return new MockResponse('<script src="/EduTrack/assets/main.js"></script>');
      if (String(url) === manifestUrl) return new MockResponse(manifest);
      if (assets.includes(String(url))) return new MockResponse('cached asset');
      throw new Error('unexpected URL: ' + url);
    },
  });

  await harness.dispatchMessage({
    origin: 'https://example.github.io',
    data: { type: 'PRECACHE_EDUTRACK_SHELL' },
  });

  assert.ok(harness.stores.get(SHELL_CACHE)?.has(SCOPE), 'shell HTML is cached');
  for (const asset of assets) {
    assert.ok(harness.stores.get(ASSET_CACHE)?.has(asset), `asset is cached: ${asset}`);
  }
  assert.ok(fetchCalls.includes(manifestUrl), 'Vite manifest is requested');
});

test('service worker ignores non-GET and cross-origin requests', async () => {
  const harness = createHarness();
  const postResult = await harness.dispatchFetch({
    method: 'POST',
    mode: 'cors',
    destination: '',
    url: new URL('api/write', SCOPE).href,
  });
  const externalResult = await harness.dispatchFetch({
    method: 'GET',
    mode: 'cors',
    destination: 'script',
    url: 'https://cdn.example.net/app.js',
  });

  assert.equal(postResult, undefined);
  assert.equal(externalResult, undefined);
});

test('activation removes obsolete EduTrack caches but preserves current and unrelated caches', async () => {
  const harness = createHarness({
    initialCaches: {
      [SHELL_CACHE]: {},
      [ASSET_CACHE]: {},
      'edutrack-old-v0': {},
      'another-app-cache': {},
    },
  });

  await harness.activate();

  assert.deepEqual([...harness.stores.keys()].sort(), [ASSET_CACHE, SHELL_CACHE, 'another-app-cache'].sort());
});
