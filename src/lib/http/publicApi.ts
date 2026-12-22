const ERROR_CACHE_CONTROL = 'public, max-age=0, s-maxage=30';
const ERROR_TTL_MS = 30_000;
// The first attempt and the two retries of the screen all reach the source.
const FAILURES_TO_REMEMBER = 3;
const FAILURE_COUNT_TTL_MS = 60_000;

type Handler = (request: Request) => Promise<Response>;

/**
 * Shared guard of the public GET endpoints: no query strings, and a source that keeps failing is not asked again right
 * away. A short failure is not remembered, so the screen's own retries can still bring data.
 */
export function guardPublicApi(handle: Handler): Handler {
  // Kept in the instance because the Vercel CDN does not cache 503 responses.
  let failure: { until: number; response: Response } | null = null;
  let failuresInARow = 0;
  let lastFailureAt = 0;

  return async function guarded(request) {
    if (request.method !== 'GET') return handle(request);
    // Every distinct URL is a new CDN cache entry, so a query string would run the loader each time.
    if (new URL(request.url).search) {
      return Response.json(
        { error: 'BAD_REQUEST', message: 'Esta consulta no admite parámetros.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (failure && Date.now() < failure.until) return failure.response.clone();

    const response = await handle(request);
    if (response.status === 200) failuresInARow = 0;
    if (response.status !== 503) return response;
    if (Date.now() - lastFailureAt > FAILURE_COUNT_TTL_MS) failuresInARow = 0;
    lastFailureAt = Date.now();
    failuresInARow += 1;
    if (failuresInARow < FAILURES_TO_REMEMBER) return response;
    // Only now: a CDN that cached an earlier failure would also answer the retries with it.
    response.headers.set('Cache-Control', ERROR_CACHE_CONTROL);
    failure = { until: Date.now() + ERROR_TTL_MS, response: response.clone() };
    return response;
  };
}
