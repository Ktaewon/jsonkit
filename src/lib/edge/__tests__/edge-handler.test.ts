import { describe, it, expect, vi } from 'vitest';
import {
  createEdgeHandler,
  getCanonicalHost,
  matchesProxy,
  type EdgeManifest,
} from '../edge-handler';

const manifest: EdgeManifest = {
  buildId: 'b1',
  assetPrefix: '/cdn-cgi/_jk/b1/',
  configHeaders: [
    {
      regex: '^(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$',
      headers: [['X-Frame-Options', 'SAMEORIGIN']],
    },
  ],
  notFound: { html: 'nf-html', rsc: 'nf-rsc' },
  routes: {
    '/en/beautify': {
      type: 'app',
      status: 200,
      headers: { 'x-nextjs-stale-time': '300' },
      html: ['html', '"e-html"'],
      rsc: ['rsc', '"e-rsc"'],
      segments: { '/_tree': ['tree', '"e-tree"'] },
    },
    '/robots.txt': {
      type: 'route',
      status: 200,
      headers: {
        'content-type': 'text/plain',
        'cache-control': 'public, max-age=0, must-revalidate',
      },
      body: ['robots', '"e-robots"'],
    },
  },
};

const assets = {
  fetch: vi.fn(async (input: string | URL | Request) => {
    const file = String(input).split('/').pop();
    return new Response(`body:${file}`);
  }),
};

const handle = createEdgeHandler(manifest);
const FALLBACK = 'fallback';

/** `path` is a path on https://jsonkit.org, or an absolute URL. */
async function run(path: string, init: RequestInit = {}) {
  const fallback = vi.fn(async () => new Response(FALLBACK, { status: 299 }));
  const url = path.startsWith('/') ? `https://jsonkit.org${path}` : path;
  const res = await handle(new Request(url, init), assets, fallback);
  return { res, text: await res.text(), fellBack: fallback.mock.calls.length > 0 };
}

describe('createEdgeHandler', () => {
  it('prerendered HTML', async () => {
    const { res, text } = await run('/en/beautify', { headers: { 'accept-language': 'en' } });
    expect(res.status).toBe(200);
    expect(text).toBe('body:html');
    expect(res.headers.get('etag')).toBe('"e-html"');
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('link')).toContain('hreflang="x-default"');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('RSC, segment prefetch, HEAD', async () => {
    expect((await run('/en/beautify?_rsc=1', { headers: { rsc: '1' } })).text).toBe('body:rsc');
    const seg = await run('/en/beautify', {
      headers: { rsc: '1', 'next-router-segment-prefetch': '/_tree' },
    });
    expect(seg.text).toBe('body:tree');
    expect(seg.res.headers.get('x-nextjs-postponed')).toBe('2');
    const head = await run('/en/beautify', { method: 'HEAD' });
    expect(head.text).toBe('');
    expect(head.res.headers.get('etag')).toBe('"e-html"');
  });

  it('unknown paths are the prerendered 404 without the Next server', async () => {
    const page = await run('/en/nope');
    expect(page.res.status).toBe(404);
    expect(page.text).toBe('body:nf-html');
    expect(page.res.headers.get('cache-control')).toContain('no-store');
    const rsc = await run('/en/nope', { headers: { rsc: '1' } });
    expect(rsc.text).toBe('body:nf-rsc');
    const bot = await run('/wp-login.php');
    expect(bot.res.status).toBe(404);
    expect(bot.res.headers.get('link')).toBeNull();
  });

  it('locale redirects are 301, absolute, not cacheable', async () => {
    const { res } = await run('/beautify?a=1', { headers: { 'accept-language': 'ko' } });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://jsonkit.org/ko/beautify?a=1');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('cache-control')).toContain('private');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('locale redirect on the canonical host keeps the query string', async () => {
    const { res, fellBack } = await run('/beautify?x=1');
    expect(fellBack).toBe(false);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://jsonkit.org/en/beautify?x=1');
    expect(res.headers.get('cache-control')).toBe(
      'private, no-cache, no-store, max-age=0, must-revalidate'
    );
  });

  it('query string is kept as sent (not re-encoded)', async () => {
    const { res } = await run('/beautify?a=1&b=%20&c=x+y');
    expect(res.headers.get('location')).toBe('https://jsonkit.org/en/beautify?a=1&b=%20&c=x+y');
  });

  it('locale redirect on www ends on the canonical origin', async () => {
    // www is canonicalized first, then jsonkit.org/beautify redirects to /en/beautify
    const www = await run('https://www.jsonkit.org/beautify?x=1');
    expect(www.res.status).toBe(301);
    expect(www.res.headers.get('location')).toBe('https://jsonkit.org/beautify?x=1');
    const next = await run(www.res.headers.get('location')!);
    expect(next.res.status).toBe(301);
    expect(next.res.headers.get('location')).toBe('https://jsonkit.org/en/beautify?x=1');
    expect(next.res.headers.get('cache-control')).toContain('no-store');
  });

  it('locale redirect on a non-production host stays on that origin', async () => {
    const { res } = await run('http://localhost:8787/beautify?x=1');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('http://localhost:8787/en/beautify?x=1');
    expect(res.headers.get('cache-control')).toContain('no-store');
    const preview = await run('https://jsonkit.foo.workers.dev/', {
      headers: { 'accept-language': 'ja' },
    });
    expect(preview.res.headers.get('location')).toBe('https://jsonkit.foo.workers.dev/ja');
  });

  it('wrong-case locale prefix', async () => {
    const { res } = await run('/EN/beautify?q=1', { headers: { 'accept-language': 'ko' } });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://jsonkit.org/en/beautify?q=1');
    expect(res.headers.get('cache-control')).toContain('no-store');
    // cookie sync is kept on redirects
    expect(res.headers.get('set-cookie')).toBe('NEXT_LOCALE=en; Path=/; SameSite=lax');
  });

  it('Link header x-default is the default-locale page', async () => {
    const page = await run('/en/beautify');
    expect(page.res.headers.get('link')).toContain(
      '<https://jsonkit.org/en/beautify>; rel="alternate"; hreflang="x-default"'
    );
    expect(page.res.headers.get('link')).not.toContain('<https://jsonkit.org/beautify>');
    const home = await run('/ko');
    expect(home.res.status).toBe(404); // not in the test manifest; the header is still set
    expect(home.res.headers.get('link')).toContain(
      '<https://jsonkit.org/en>; rel="alternate"; hreflang="x-default"'
    );
  });

  it('route handlers keep their own headers', async () => {
    const { res, text } = await run('/robots.txt');
    expect(text).toBe('body:robots');
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
  });

  it.each([
    ['/en/beautify', { method: 'POST' }],
    ['/_next/image?url=x', {}],
    ['/en/beautify/', {}],
    ['/en//beautify', {}],
    ['/en/beaut%69fy', {}],
    ['/%E0%A4%A', {}],
    ['/en/beautify', { headers: { cookie: '__prerender_bypass=1' } }],
    ['/en/beautify', { headers: { 'next-action': 'abc' } }],
    ['/en/beautify', { headers: { rsc: '1', 'next-router-segment-prefetch': '/unknown' } }],
  ] as Array<[string, RequestInit]>)('%s goes to OpenNext', async (path, init) => {
    const { fellBack, text } = await run(path, init);
    expect(fellBack).toBe(true);
    expect(text).toBe(FALLBACK);
  });

  describe('host canonicalization', () => {
    it('www → canonical host, raw path and query kept', async () => {
      const { res, fellBack } = await run('https://www.jsonkit.org/en/beautify?a=1&b=%20');
      expect(fellBack).toBe(false);
      expect(res.status).toBe(301);
      expect(res.headers.get('location')).toBe('https://jsonkit.org/en/beautify?a=1&b=%20');
      expect(res.headers.get('set-cookie')).toBeNull();
    });

    it.each(['/_next/static/x.js', '/api/x', '/robots.txt', '/', '/en/beautify/'])(
      'www applies to %s too',
      async (path) => {
        const { res, fellBack } = await run(`https://www.jsonkit.org${path}`);
        expect(fellBack).toBe(false);
        expect(res.status).toBe(301);
        expect(res.headers.get('location')).toBe(`https://jsonkit.org${path}`);
      }
    );

    it('non-GET/HEAD gets 308', async () => {
      const post = await run('https://www.jsonkit.org/api/x?y=1', { method: 'POST', body: 'b' });
      expect(post.fellBack).toBe(false);
      expect(post.res.status).toBe(308);
      expect(post.res.headers.get('location')).toBe('https://jsonkit.org/api/x?y=1');
      const head = await run('https://www.jsonkit.org/en', { method: 'HEAD' });
      expect(head.res.status).toBe(301);
      const insecurePost = await run('http://jsonkit.org/en/beautify', { method: 'POST' });
      expect(insecurePost.res.status).toBe(308);
      expect(insecurePost.res.headers.get('location')).toBe('https://jsonkit.org/en/beautify');
    });

    it('http → https on the canonical and www hosts', async () => {
      const apex = await run('http://jsonkit.org/en');
      expect(apex.res.status).toBe(301);
      expect(apex.res.headers.get('location')).toBe('https://jsonkit.org/en');
      const www = await run('http://www.jsonkit.org/en/beautify?x=1');
      expect(www.res.status).toBe(301);
      expect(www.res.headers.get('location')).toBe('https://jsonkit.org/en/beautify?x=1');
    });

    it('https pages on the canonical host are served', async () => {
      const { res, text } = await run('https://jsonkit.org/en/beautify');
      expect(res.status).toBe(200);
      expect(text).toBe('body:html');
    });

    it.each([
      'http://localhost:8787/en/beautify',
      'http://127.0.0.1:8787/en/beautify',
      'https://jsonkit.foo.workers.dev/en/beautify',
      'https://www.example.com/en/beautify',
      'https://notjsonkit.org/en/beautify',
    ])('%s is not redirected', async (url) => {
      const { res, text } = await run(url);
      expect(res.status).toBe(200);
      expect(text).toBe('body:html');
    });

    it('uses the host from baseUrl', async () => {
      const custom = createEdgeHandler(manifest, { baseUrl: 'https://example.com/' });
      const fallback = async () => new Response(FALLBACK);
      const www = await custom(new Request('https://www.example.com/en?a=1'), assets, fallback);
      expect(www.status).toBe(301);
      expect(www.headers.get('location')).toBe('https://example.com/en?a=1');
      const old = await custom(
        new Request('https://www.jsonkit.org/en/beautify'),
        assets,
        fallback
      );
      expect(old.status).toBe(200);
      const locale = await custom(new Request('https://example.com/beautify'), assets, fallback);
      expect(locale.headers.get('location')).toBe('https://example.com/en/beautify');
    });

    it('getCanonicalHost falls back to jsonkit.org for unusable values', () => {
      expect(getCanonicalHost('https://jsonkit.org')).toBe('jsonkit.org');
      expect(getCanonicalHost('https://JsonKit.org/')).toBe('jsonkit.org');
      expect(getCanonicalHost('https://example.com')).toBe('example.com');
      for (const value of [
        undefined,
        '',
        'not a url',
        'http://example.com',
        'https://localhost:3000',
        'https://localhost',
        'https://127.0.0.1',
        'https://example.com:8443',
        'https://jsonkit.foo.workers.dev',
        'https://www.example.com',
      ]) {
        expect(getCanonicalHost(value), String(value)).toBe('jsonkit.org');
      }
    });
  });

  it('matchesProxy mirrors the src/proxy.ts matcher', () => {
    expect(matchesProxy('/')).toBe(true);
    expect(matchesProxy('/en/beautify')).toBe(true);
    expect(matchesProxy('/api/x')).toBe(false);
    expect(matchesProxy('/apixyz')).toBe(false);
    expect(matchesProxy('/robots.txt')).toBe(false);
    expect(matchesProxy('/_vercel/x')).toBe(false);
  });
});
