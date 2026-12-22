import { afterEach, describe, expect, test, vi } from 'vitest';
import { createClimatologyHandler } from '../../api/climatology.js';
import { createCurrentSnowHandler } from '../../api/current-snow.js';
import { createForecastHandler } from '../../api/forecast.js';
import { createHourlyHandler } from '../../api/hourly.js';
import { createModelRunsHandler } from '../../api/model-runs.js';
import { createRegionalGridHandler } from '../../api/regional-grid.js';
import { createRegionalHandler } from '../../api/regional.js';
import { createRoadHandler } from '../../api/road.js';
import { createWebcamHandler } from '../../api/webcam.js';

const endpoints = [
  ['climatology', createClimatologyHandler],
  ['current-snow', createCurrentSnowHandler],
  ['forecast', createForecastHandler],
  ['hourly', createHourlyHandler],
  ['model-runs', createModelRunsHandler],
  ['regional-grid', createRegionalGridHandler],
  ['regional', createRegionalHandler],
  ['road', createRoadHandler],
  ['webcam', createWebcamHandler],
] as const;

describe.each(endpoints)('/api/%s', (name, create) => {
  const url = `https://example.com/api/${name}`;

  afterEach(() => {
    vi.useRealTimers();
  });

  test('answers 400 to a query string without running the loader', async () => {
    const loader = vi.fn(async () => ({}));
    const response = await create(loader)(new Request(`${url}?x=1`));
    expect(response.status).toBe(400);
    expect(loader).not.toHaveBeenCalled();
  });

  const down = async () => {
    throw new Error('down');
  };

  test('two failures are not remembered: the second retry brings data', async () => {
    const loader = vi.fn().mockImplementationOnce(down).mockImplementationOnce(down).mockResolvedValue({ ok: true });
    const handler = create(loader);

    const first = await handler(new Request(url));
    const retry = await handler(new Request(url));
    const secondRetry = await handler(new Request(url));

    expect([first.status, retry.status, secondRetry.status]).toEqual([503, 503, 200]);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(retry.headers.get('cache-control')).toBe('no-store');
  });

  test('after a third failure in a row, does not ask the source again for 30 seconds', async () => {
    vi.useFakeTimers();
    const loader = vi.fn(down);
    const handler = create(loader);

    await handler(new Request(url));
    await handler(new Request(url));
    const third = await handler(new Request(url));
    vi.advanceTimersByTime(29_000);
    const fourth = await handler(new Request(url));

    expect(loader).toHaveBeenCalledTimes(3);
    expect([third.status, fourth.status]).toEqual([503, 503]);
    expect(third.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    expect(fourth.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    expect(await fourth.json()).toEqual(await third.json());

    vi.advanceTimersByTime(1_000);
    await handler(new Request(url));
    expect(loader).toHaveBeenCalledTimes(4);
  });

  test('forgets the failures once the last one is more than 60 seconds old', async () => {
    vi.useFakeTimers();
    const loader = vi.fn(down);
    const handler = create(loader);

    await handler(new Request(url));
    await handler(new Request(url));
    vi.advanceTimersByTime(60_001);
    const late = await handler(new Request(url));
    await handler(new Request(url));

    expect(late.headers.get('cache-control')).toBe('no-store');
    expect(loader).toHaveBeenCalledTimes(4);
  });

  test('a success starts the count of failures again', async () => {
    const loader = vi
      .fn()
      .mockImplementationOnce(down)
      .mockImplementationOnce(down)
      .mockResolvedValueOnce({ ok: true })
      .mockImplementationOnce(down)
      .mockImplementationOnce(down)
      .mockResolvedValue({ ok: true });
    const handler = create(loader);

    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await handler(new Request(url))).status);

    expect(statuses).toEqual([503, 503, 200, 503, 503, 200]);
  });
});
