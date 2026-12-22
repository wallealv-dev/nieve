import { describe, expect, test, vi } from 'vitest';
import { registerServiceWorker } from './register.js';

describe('registerServiceWorker', () => {
  test('returns unsupported when service workers are unavailable', async () => {
    expect(await registerServiceWorker({} as Navigator)).toEqual({ status: 'unsupported', registration: null });
  });

  test('registers the app service worker', async () => {
    const registration = { update: vi.fn() } as unknown as ServiceWorkerRegistration;
    const navigatorLike = {
      serviceWorker: { register: vi.fn().mockResolvedValue(registration) },
    } as unknown as Navigator;
    const result = await registerServiceWorker(navigatorLike);
    expect(navigatorLike.serviceWorker.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(result).toEqual({ status: 'registered', registration });
  });

  test('announces an update only when a new worker installs over an active one', async () => {
    const worker = { state: 'installing', addEventListener: vi.fn() };
    const registration = {
      active: null as object | null,
      waiting: null,
      installing: worker,
      addEventListener: vi.fn(),
    };
    const navigatorLike = {
      serviceWorker: { register: vi.fn().mockResolvedValue(registration) },
    } as unknown as Navigator;
    const onUpdate = vi.fn();
    window.addEventListener('snow-monitor:update-available', onUpdate);
    const installWorker = () => {
      registration.addEventListener.mock.lastCall![1]();
      worker.state = 'installed';
      worker.addEventListener.mock.lastCall![1]();
    };

    await registerServiceWorker(navigatorLike);
    expect(registration.addEventListener).toHaveBeenCalledWith('updatefound', expect.any(Function));
    installWorker();
    expect(onUpdate).not.toHaveBeenCalled();

    registration.active = {};
    worker.state = 'installing';
    installWorker();
    expect(onUpdate).toHaveBeenCalledTimes(1);
    window.removeEventListener('snow-monitor:update-available', onUpdate);
  });

  test('returns failed instead of throwing', async () => {
    const navigatorLike = {
      serviceWorker: { register: vi.fn().mockRejectedValue(new Error('blocked')) },
    } as unknown as Navigator;
    const result = await registerServiceWorker(navigatorLike);
    expect(result.status).toBe('failed');
    expect(result.registration).toBeNull();
    expect(result.message).toBe('blocked');
  });

  test('looks for a new version when an installed app comes back to the front', async () => {
    const registration = { update: vi.fn().mockResolvedValue(undefined) };
    const navigatorLike = {
      serviceWorker: { register: vi.fn().mockResolvedValue(registration) },
    } as unknown as Navigator;
    await registerServiceWorker(navigatorLike);
    expect(registration.update).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  test('passes on the worker notice that fresher data arrived', async () => {
    const serviceWorker = Object.assign(new EventTarget(), { register: vi.fn().mockResolvedValue({}) });
    const onData = vi.fn();
    window.addEventListener('snow-monitor:data-updated', onData);
    await registerServiceWorker({ serviceWorker } as unknown as Navigator);
    serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'otra cosa' } }));
    expect(onData).not.toHaveBeenCalled();
    serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'snow-monitor:data-updated' } }));
    expect(onData).toHaveBeenCalledTimes(1);
    window.removeEventListener('snow-monitor:data-updated', onData);
  });
});
