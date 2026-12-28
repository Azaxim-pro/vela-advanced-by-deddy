import { resolveFinancialProxyRequest } from '../../server/financial-proxy-core.mjs';

const responseCache = new Map();
const inFlight = new Map();
const MAX_CACHE_ENTRIES = 512;

async function requestUpstream(resolved) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const upstream = await fetch(resolved.upstreamUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json, application/xml;q=0.9, */*;q=0.5',
        'User-Agent': 'DeddySuperTerminal/2.16.0 (financial-proxy)',
        ...resolved.headers,
      },
      signal: controller.signal,
      redirect: 'error',
    });
    const body = await upstream.text();
    const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    const retryAfter = upstream.headers.get('retry-after') || undefined;
    return { status: upstream.status, body, contentType, retryAfter };
  } catch (err) {
    return {
      status: 502,
      body: JSON.stringify({ provider: resolved.sourceId, error: `Sumber tidak dapat dijangkau (${err?.name ?? 'error'})` }),
      contentType: 'application/json; charset=utf-8',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export default {
  async fetch(request) {
    if (request.method !== 'GET') {
      return Response.json(
        { provider: 'financial', error: 'Hanya GET yang didukung' },
        { status: 405, headers: { Allow: 'GET' } },
      );
    }

    const resolved = resolveFinancialProxyRequest(request.url);
    if (!resolved.ok) {
      if (resolved.localOnly) {
        return Response.json(resolved.localOnly, {
          status: resolved.status,
          headers: {
            'Cache-Control': 'no-store',
            'X-Data-Provider': resolved.localOnly.provider,
          },
        });
      }
      return Response.json(
        { provider: 'financial', error: resolved.error },
        { status: resolved.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const key = resolved.upstreamUrl;
    const now = Date.now();
    const cached = responseCache.get(key);
    if (cached && cached.expiresAt > now) {
      return new Response(cached.body, {
        status: 200,
        headers: {
          'Content-Type': cached.contentType,
          'X-Data-Provider': resolved.sourceId,
          'X-Data-Cache': 'HIT',
          'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=10',
        },
      });
    }

    let job = inFlight.get(key);
    if (!job) {
      job = requestUpstream(resolved).finally(() => inFlight.delete(key));
      inFlight.set(key, job);
    }
    const result = await job;

    const headers = new Headers({
      'Content-Type': result.contentType,
      'X-Data-Provider': resolved.sourceId,
      'X-Data-Cache': 'MISS',
      'Cache-Control': 'no-store',
    });
    if (result.retryAfter) headers.set('Retry-After', result.retryAfter);

    if (result.status === 200 && resolved.cacheTtlMs > 0) {
      for (const [cacheKey, value] of responseCache) {
        if (value.expiresAt <= now) responseCache.delete(cacheKey);
      }
      if (responseCache.size >= MAX_CACHE_ENTRIES) {
        const oldest = responseCache.keys().next().value;
        if (oldest) responseCache.delete(oldest);
      }
      responseCache.set(key, {
        body: result.body,
        contentType: result.contentType,
        expiresAt: now + resolved.cacheTtlMs,
      });
    }

    return new Response(result.body, { status: result.status, headers });
  },
};
