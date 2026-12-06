import type { CurrentWeather, WeatherProvider } from '../../ports/weather.ts';
import { publicUrl, type AddressResolver } from '../agent-browser/network.ts';
import { requestPublicPreview, type PreviewRequest } from './link-preview.ts';

const reading = (value: unknown) => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};

export function parseWttrWeather(body: Uint8Array): CurrentWeather {
  const json = JSON.parse(Buffer.from(body).toString('utf8')) as {
    current_condition?: Array<{
      temp_C?: unknown;
      humidity?: unknown;
      weatherDesc?: Array<{ value?: unknown }>;
    }>;
  };
  const current = Array.isArray(json?.current_condition) ? json.current_condition[0] : undefined;
  const tempC = reading(current?.temp_C);
  const humidity = reading(current?.humidity);
  const description = current?.weatherDesc?.[0]?.value;
  if (tempC === null || humidity === null || typeof description !== 'string')
    throw new Error('Weather response is not supported.');
  return { tempC, humidity, description: description.trim().slice(0, 80) };
}

export function createPublicWeather(
  options: { resolver?: AddressResolver; request?: PreviewRequest; timeoutMs?: number } = {},
): WeatherProvider {
  const request = options.request ?? requestPublicPreview;
  return {
    async current(location, stop) {
      const timeout = AbortSignal.timeout(Math.min(6000, options.timeoutMs ?? 6000));
      const signal = stop ? AbortSignal.any([stop, timeout]) : timeout;
      const resolved = await publicUrl(
        `https://wttr.in/${encodeURIComponent(location)}?format=j1`,
        options.resolver,
      );
      signal.throwIfAborted();
      const result = await request({
        ...resolved,
        signal,
        maxBytes: 256 * 1024,
        metadata: false,
        purpose: 'download',
      });
      signal.throwIfAborted();
      if (
        result.status !== 200 ||
        result.body.byteLength > 256 * 1024 ||
        (result.headers['content-encoding'] && result.headers['content-encoding'] !== 'identity')
      )
        throw new Error('Weather response is not supported.');
      return parseWttrWeather(result.body);
    },
  };
}
