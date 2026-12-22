import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { stampServiceWorker } from './stampServiceWorker.js';

const source = readFileSync('public/sw.js', 'utf8');
const ORIGIN = 'https://nieve.test';
const NETWORK_TIMEOUT_MS = 4_000;

type Network = (url: string) => Promise<Response>;

class FakeCache {
  entries = new Map<string, Response>();
  constructor(private network: () => Network) {}
  async match(request: Request | string) {
    return this.entries.get(new URL(typeof request === 'string' ? request : request.url, ORIGIN).href)?.clone();
  }
  async put(request: Request | string, response: Response) {
    this.entries.set(new URL(typeof request === 'string' ? request : request.url, ORIGIN).href, response.clone());
  }
  async addAll(paths: string[]) {
    for (const path of paths) await this.put(path, await this.network()(new URL(path, ORIGIN).href));
  }
}

class FakeCaches {
  stores = new Map<string, FakeCache>();
  constructor(private network: () => Network) {}
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache(this.network));
    return this.stores.get(name)!;
  }
  async keys() { return [...this.stores.keys()]; }
  async delete(name: string) { return this.stores.delete(name); }
  async match(request: Request | string) {
    for (const cache of this.stores.values()) {
      const hit = await cache.match(request);
      if (hit) return hit;
    }
    return undefined;
  }
}

/** Runs the real public/sw.js, as the build ships it, against fake caches and a scripted network. */
function browser() {
  const state = { network: (async () => new Response('')) as Network };
  const caches = new FakeCaches(() => state.network);
  const messages: unknown[] = [];

  const start = (assets: string[]) => {
    const listeners = new Map<string, (event: unknown) => void>();
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
      skipWaiting: vi.fn(),
      clients: { claim: async () => {}, matchAll: async () => [{ postMessage: (m: unknown) => messages.push(m) }] },
    };
    runInContext(stampServiceWorker(source, assets), createContext({
      self, caches, URL, Response, Headers, Date, setTimeout, clearTimeout, Promise,
      fetch: (request: Request) => state.network(request.url),
    }));
    const lifecycle = async (type: string) => {
      const pending: Promise<unknown>[] = [];
      listeners.get(type)!({ waitUntil: (p: Promise<unknown>) => pending.push(p) });
      await Promise.all(pending);
    };
    const get = (path: string, mode = 'cors') => {
      let answer: Promise<Response> | undefined;
      const background: Promise<unknown>[] = [];
      const url = new URL(path, ORIGIN).href;
      listeners.get('fetch')!({
        request: { url, method: 'GET', mode },
        respondWith: (p: Promise<Response>) => { answer = p; },
        waitUntil: (p: Promise<unknown>) => background.push(p),
      });
      return { answer: answer!, background };
    };
    return { install: async () => { await lifecycle('install'); await lifecycle('activate'); }, get };
  };
  return { state, caches, messages, start };
}

const road = (status: string) => async () => Response.json({ status });
const slow = (network: Network, ms: number): Network =>
  (url) => new Promise((resolve) => { setTimeout(() => void network(url).then(resolve), ms); });

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-08-03T10:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

describe('datos de /api', () => {
  test('con conexión muestra el estado de ahora, no el de la visita anterior', async () => {
    const { state, start } = browser();
    const worker = start([]);
    state.network = road('open');
    await (await worker.get('/api/road').answer).json();

    vi.advanceTimersByTime(3 * 24 * 60 * 60 * 1000);
    state.network = road('closed');
    expect(await (await worker.get('/api/road').answer).json()).toEqual({ status: 'closed' });
  });

  test('sin conexión, o si el servidor falla, muestra el último dato guardado', async () => {
    const { state, start } = browser();
    const worker = start([]);
    state.network = road('chains-required');
    await worker.get('/api/road').answer;

    vi.advanceTimersByTime(60 * 60 * 1000);
    state.network = async () => { throw new TypeError('offline'); };
    expect(await (await worker.get('/api/road').answer).json()).toEqual({ status: 'chains-required' });
    state.network = async () => Response.json({ error: 'ROAD_STATUS_UNAVAILABLE' }, { status: 503 });
    expect(await (await worker.get('/api/road').answer).json()).toEqual({ status: 'chains-required' });
  });

  test('sin conexión y sin nada guardado lo dice, y el error del servidor llega tal cual', async () => {
    const { state, start } = browser();
    const worker = start([]);
    state.network = async () => { throw new TypeError('offline'); };
    const offline = await worker.get('/api/road').answer;
    expect(offline.status).toBe(503);
    expect(await offline.json()).toMatchObject({ error: 'OFFLINE' });

    state.network = async () => Response.json({ error: 'ROAD_STATUS_UNAVAILABLE' }, { status: 503 });
    expect(await (await worker.get('/api/road').answer).json()).toEqual({ error: 'ROAD_STATUS_UNAVAILABLE' });
  });

  test('con señal mala no espera para siempre: muestra lo guardado y avisa cuando llega lo nuevo', async () => {
    const { state, messages, start } = browser();
    const worker = start([]);
    state.network = road('open');
    await worker.get('/api/road').answer;
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);

    let requests = 0;
    const closed = road('closed');
    state.network = slow(async () => { requests += 1; return closed(); }, NETWORK_TIMEOUT_MS + 3_000);
    const { answer, background } = worker.get('/api/road');
    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS);
    expect(await (await answer).json()).toEqual({ status: 'open' });
    expect(messages).toEqual([]);

    await vi.advanceTimersByTimeAsync(3_000);
    await Promise.all(background);
    expect(messages).toEqual([{ type: 'snow-monitor:data-updated' }]);

    // The page asks again on that notice: it gets the new answer at once, without another slow request.
    expect(await (await worker.get('/api/road').answer).json()).toEqual({ status: 'closed' });
    expect(requests).toBe(1);
  });

  test('una versión nueva no borra lo último guardado para ver sin conexión', async () => {
    const { state, start } = browser();
    state.network = road('open');
    const old = start(['/assets/a-1.js']);
    await old.install();
    await old.get('/api/road').answer;
    const next = start(['/assets/a-2.js']);
    await next.install();
    vi.advanceTimersByTime(60 * 60 * 1000);
    state.network = async () => { throw new TypeError('offline'); };
    expect(await (await next.get('/api/road').answer).json()).toEqual({ status: 'open' });
  });
});

describe('versión de la app', () => {
  const page = (version: string): Network => async (url) => new Response(`${version}:${new URL(url).pathname}`);

  test('al abrirla con conexión llega la versión publicada, no la guardada', async () => {
    const { state, start } = browser();
    state.network = page('v1');
    const worker = start(['/assets/a-1.js']);
    await worker.install();
    state.network = page('v2');
    expect(await (await worker.get('/', 'navigate').answer).text()).toBe('v2:/');
  });

  test('sin conexión abre completa, también lo que nunca se había cargado', async () => {
    const { state, start } = browser();
    state.network = page('v1');
    const worker = start(['/assets/index-1.js', '/assets/chart-1.js']);
    await worker.install();
    state.network = async () => { throw new TypeError('offline'); };
    expect(await (await worker.get('/', 'navigate').answer).text()).toBe('v1:/');
    expect(await (await worker.get('/assets/chart-1.js').answer).text()).toBe('v1:/assets/chart-1.js');
  });

  test('una página abierta sigue encontrando sus archivos aunque se instale la versión siguiente', async () => {
    const { state, caches, start } = browser();
    state.network = page('v1');
    await start(['/assets/chart-1.js']).install();
    state.network = page('v2');
    const second = start(['/assets/chart-2.js']);
    await second.install();
    state.network = async () => new Response('not found', { status: 404 });
    expect(await (await second.get('/assets/chart-1.js').answer).text()).toBe('v1:/assets/chart-1.js');

    state.network = page('v3');
    await start(['/assets/chart-3.js']).install();
    expect((await caches.keys()).filter((key) => key.endsWith('-shell'))).toHaveLength(2);
  });

  test('limpia los datos viejos de la versión anterior del worker', async () => {
    const { state, caches, start } = browser();
    await (await caches.open('snow-monitor-v3-2-data')).put('/api/road', Response.json({ status: 'open' }));
    state.network = page('v1');
    await start([]).install();
    expect(await caches.keys()).not.toContain('snow-monitor-v3-2-data');
  });
});

describe('stampServiceWorker', () => {
  test('cambia solo cuando cambia lo publicado', () => {
    const one = stampServiceWorker(source, ['/assets/a-1.js', '/assets/b-1.css']);
    expect(stampServiceWorker(source, ['/assets/b-1.css', '/assets/a-1.js'])).toBe(one);
    expect(stampServiceWorker(source, ['/assets/a-2.js', '/assets/b-1.css'])).not.toBe(one);
  });

  test('frena el build si el worker ya no tiene dónde escribir la versión', () => {
    expect(() => stampServiceWorker('const x = 1;', [])).toThrow(/sw\.js/);
  });
});
