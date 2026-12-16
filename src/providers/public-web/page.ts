import type { PageReader } from '../../ports/page-read.ts';
import { publicUrl, type AddressResolver } from '../agent-browser/network.ts';
import { requestPublicPreview, type PreviewRequest } from './link-preview.ts';

/**
 * A public page as markup, over the same guarded path the link preview already uses.
 *
 * Every request goes through `publicUrl` (which refuses a private address) and then through the
 * preview transport, which pins the resolved address, caps the body and refuses an encoded
 * response. A redirect is followed only to another public address, at most three times.
 */
export function createPublicPageReader(
  options: { resolver?: AddressResolver; request?: PreviewRequest; timeoutMs?: number } = {},
): PageReader {
  const request = options.request ?? requestPublicPreview;
  return {
    async read(value, maxBytes, signal) {
      const deadline = AbortSignal.any([
        AbortSignal.timeout(options.timeoutMs ?? 20_000),
        ...(signal ? [signal] : []),
      ]);
      let current = value;
      for (let redirects = 0; redirects <= 3; redirects++) {
        const resolved = await publicUrl(current, options.resolver);
        const response = await request({
          url: resolved.url,
          address: resolved.address,
          signal: deadline,
          maxBytes,
          metadata: false,
          purpose: 'download',
        });
        const location = response.headers.location;
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          if (!location) throw new Error('The page redirected without a destination.');
          current = new URL(location, resolved.url).href;
          continue;
        }
        if (response.status < 200 || response.status >= 300)
          throw new Error(`The page answered ${response.status}.`);
        const type = response.headers['content-type'] ?? '';
        if (!/^(?:text\/html|application\/xhtml\+xml|text\/plain)(?:;|$)/i.test(type))
          throw new Error('That link is not a readable page.');
        return {
          html: Buffer.from(response.body).toString('utf8'),
          finalUrl: resolved.url.href,
        };
      }
      throw new Error('The page redirected too many times.');
    },
  };
}
