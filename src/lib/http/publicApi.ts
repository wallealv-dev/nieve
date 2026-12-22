export const ERROR_CACHE_CONTROL = 'public, max-age=0, s-maxage=30';
const ERROR_TTL_MS = 30_000;

type Handler = (request: Request) => Promise<Response>;

/** Shared guard of the public GET endpoints: no query strings, and a failing source is not asked again right away. */
export function guardPublicApi(handle: Handler): Handler {
  // Kept in the instance because the Vercel CDN does not cache 503 responses.
  let failure: { until: number; response: Response } | null = null;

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
    if (response.status !== 503) return response;
    failure = { until: Date.now() + ERROR_TTL_MS, response: response.clone() };
    return response;
  };
}
