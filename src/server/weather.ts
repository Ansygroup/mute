import type { FastifyInstance } from 'fastify';
import type { CurrentWeather, WeatherProvider } from '../ports/weather.ts';

export const weatherLocation = /^(?=.*\p{L})[\p{L}\p{M} ,-]{1,64}$/u;

export function registerWeather(
  app: FastifyInstance,
  provider: WeatherProvider | undefined,
  options: { ttlMs?: number; maxEntries?: number; now?: () => number } = {},
) {
  const ttl = options.ttlMs ?? 600_000;
  const maxEntries = options.maxEntries ?? 64;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { expiresAt: number; value: Promise<CurrentWeather> }>();
  app.get(
    '/api/weather',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const raw = (request.query as { location?: unknown }).location;
      const location = (typeof raw === 'string' ? raw : raw === undefined ? 'Cairo' : '')
        .normalize('NFC')
        .replace(/\s+/g, ' ')
        .trim();
      if (!weatherLocation.test(location))
        return reply.code(400).send({
          error: 'Enter a place name using letters, spaces, commas or hyphens (up to 64).',
        });
      if (!provider)
        return reply.code(503).send({ error: 'Weather is not available on this server.' });
      const key = location.toLocaleLowerCase('en');
      let entry = cache.get(key);
      if (!entry || entry.expiresAt <= now()) {
        cache.delete(key);
        const value = provider.current(location);
        const created = { expiresAt: now() + ttl, value };
        entry = created;
        cache.set(key, created);
        value.catch(() => {
          if (cache.get(key) === created) cache.delete(key);
        });
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value!);
      }
      try {
        return { location, ...(await entry.value) };
      } catch {
        return reply
          .code(502)
          .send({ error: 'Weather is unavailable right now. Try again in a few minutes.' });
      }
    },
  );
}
