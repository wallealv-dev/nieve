import { buildRegionalGrid } from '../src/lib/regional/grid.js';
import { ERROR_CACHE_CONTROL, guardPublicApi } from '../src/lib/http/publicApi.js';

const CACHE_CONTROL = 'public, max-age=0, s-maxage=10800, stale-while-revalidate=3600';
type Loader = () => Promise<unknown>;

export function createRegionalGridHandler(loader: Loader) {
  return guardPublicApi(async function handle(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return Response.json(
        { error: 'METHOD_NOT_ALLOWED', message: 'Solo se admite GET.' },
        { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'no-store' } },
      );
    }
    try {
      return Response.json(await loader(), { headers: { 'Cache-Control': CACHE_CONTROL } });
    } catch (error) {
      return Response.json(
        {
          error: 'REGIONAL_GRID_UNAVAILABLE',
          message: error instanceof Error ? error.message : 'No se pudo cargar el mapa regional.',
        },
        { status: 503, headers: { 'Cache-Control': ERROR_CACHE_CONTROL } },
      );
    }
  });
}

export const handleRegionalGridRequest = createRegionalGridHandler(buildRegionalGrid);
export default { fetch: handleRegionalGridRequest };
