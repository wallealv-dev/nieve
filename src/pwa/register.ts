export interface ServiceWorkerRegistrationResult {
  status: 'registered' | 'unsupported' | 'failed';
  registration: ServiceWorkerRegistration | null;
  message?: string;
}

function announceUpdate(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('snow-monitor:update-available'));
  }
}

function watchForUpdates(registration: ServiceWorkerRegistration): void {
  if (registration.waiting) announceUpdate();
  registration.addEventListener?.('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener?.('statechange', () => {
      if (worker.state === 'installed' && registration.active) announceUpdate();
    });
  });
}

/** An installed app can stay open for days without navigating, and browsers only look for updates then. */
function checkOnReturn(registration: ServiceWorkerRegistration): void {
  if (typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void Promise.resolve(registration.update?.()).catch(() => undefined);
  });
}

function relayNewData(container: ServiceWorkerContainer): void {
  container.addEventListener?.('message', (event) => {
    if ((event.data as { type?: string } | null)?.type !== 'snow-monitor:data-updated') return;
    window.dispatchEvent(new CustomEvent('snow-monitor:data-updated'));
  });
}

export async function registerServiceWorker(
  navigatorLike: Navigator = navigator,
): Promise<ServiceWorkerRegistrationResult> {
  if (!('serviceWorker' in navigatorLike) || !navigatorLike.serviceWorker) {
    return { status: 'unsupported', registration: null };
  }
  try {
    const registration = await navigatorLike.serviceWorker.register('/sw.js', { scope: '/' });
    watchForUpdates(registration);
    checkOnReturn(registration);
    relayNewData(navigatorLike.serviceWorker);
    return { status: 'registered', registration };
  } catch (error) {
    return {
      status: 'failed',
      registration: null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
