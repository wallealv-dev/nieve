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

  test('a single failure is not remembered: the retry brings data', async () => {
    const loader = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({ ok: true });
    const handler = create(loader);

    const first = await handler(new Request(url));
    const retry = await handler(new Request(url));

    expect(first.status).toBe(503);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(retry.status).toBe(200);
  });

  test('after a second failure in a row, does not ask the source again for 30 seconds', async () => {
    vi.useFakeTimers();
    const loader = vi.fn(async () => {
      throw new Error('down');
    });
    const handler = create(loader);

    await handler(new Request(url));
    const second = await handler(new Request(url));
    vi.advanceTimersByTime(29_000);
    const third = await handler(new Request(url));

    expect(loader).toHaveBeenCalledTimes(2);
    expect([second.status, third.status]).toEqual([503, 503]);
    expect(second.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    expect(third.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    expect(await third.json()).toEqual(await second.json());

    vi.advanceTimersByTime(1_000);
    await handler(new Request(url));
    expect(loader).toHaveBeenCalledTimes(3);
  });

  test('a success starts the count of failures again', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({ ok: true });
    const handler = create(loader);

    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await handler(new Request(url))).status);

    expect(statuses).toEqual([503, 200, 503, 200]);
  });
});
