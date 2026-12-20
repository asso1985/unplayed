import { describe, expect, it } from 'vitest';
import { getLibraryAlbums } from '../src/ytmusic';
import {
  appendActionPage,
  continuationItem,
  gridContinuationPage,
  specs,
  tileItem,
  tvFirstPage,
  twoRowItem,
  webFirstPage,
} from './fixtures/ytm';

interface Call { url: string; body: any; headers: Record<string, string> }

type Handler = (call: Call) => { status?: number; json?: unknown; text?: string } | Error;

/** A fake fetch that routes by client and records every call */
function fakeFetch(handlers: { home?: Handler; web?: Handler; tv?: Handler }) {
  const calls: Call[] = [];
  const fn = (async (input: any, init?: any) => {
    const url = String(input);
    const call: Call = { url, body: init?.body ? JSON.parse(init.body) : null, headers: init?.headers ?? {} };
    calls.push(call);
    const handler = url === 'https://music.youtube.com'
      ? handlers.home ?? (() => ({ text: '<script>ytcfg.set({"VISITOR_DATA":"visitor123"});</script>' }))
      : url.startsWith('https://music.youtube.com/youtubei/v1/browse') ? handlers.web
      : url.startsWith('https://youtubei.googleapis.com/') ? handlers.tv
      : undefined;
    if (!handler) throw new Error(`unexpected fetch ${url}`);
    const r = handler(call);
    if (r instanceof Error) throw r;
    const status = r.status ?? 200;
    return {
      ok: status < 400,
      status,
      statusText: status < 400 ? 'OK' : 'Error',
      json: async () => r.json,
      text: async () => r.text ?? JSON.stringify(r.json),
    } as Response;
  }) as typeof fetch;
  return { fn, calls, browseCalls: () => calls.filter(c => c.url !== 'https://music.youtube.com') };
}

const silent = { retryDelayMs: 0, log: () => {} };

/** WEB_REMIX library of `total` albums, 25 per page, legacy ctoken paging */
function webLibrary(total: number): Handler {
  const all = specs('w', total);
  const pageOf = (i: number) => all.slice(i * 25, i * 25 + 25).map(twoRowItem);
  const pages = Math.ceil(total / 25);
  return ({ url }) => {
    const m = url.match(/[?&]ctoken=p(\d+)/);
    const i = m ? Number(m[1]) : 0;
    const next = i + 1 < pages ? `p${i + 1}` : undefined;
    return { json: i === 0 ? webFirstPage(pageOf(0), next) : gridContinuationPage(pageOf(i), next) };
  };
}

describe('getLibraryAlbums', () => {
  it('pages through a large WEB_REMIX library (no 200-album cap)', async () => {
    const f = fakeFetch({ web: webLibrary(530) });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result).toMatchObject({ client: 'WEB_REMIX', pages: 22, complete: true });
    expect(result.albums).toHaveLength(530);
    expect(new Set(result.albums.map(a => a.browseId)).size).toBe(530);
    // never touched the TV client
    expect(f.calls.some(c => c.url.includes('googleapis'))).toBe(false);
  });

  it('sends the request ytmusicapi sends: Bearer, visitor id, WEB_REMIX context, ctoken in the query', async () => {
    const f = fakeFetch({ web: webLibrary(30) });
    await getLibraryAlbums('secret-token', { ...silent, fetchFn: f.fn });
    const [first, second] = f.browseCalls();
    expect(first.headers['Authorization']).toBe('Bearer secret-token');
    expect(first.headers['X-Goog-Visitor-Id']).toBe('visitor123');
    expect(first.body.context.client.clientName).toBe('WEB_REMIX');
    expect(first.body.context.client.clientVersion).toMatch(/^1\.\d{8}\.01\.00$/);
    expect(first.body.browseId).toBe('FEmusic_liked_albums');
    expect(second.url).toContain('ctoken=p1&continuation=p1&type=next');
  });

  it('follows 2025-style continuation commands in the request body', async () => {
    const f = fakeFetch({
      web: ({ body }) => {
        if (!body.continuation) return { json: webFirstPage([...specs('a', 25).map(twoRowItem), continuationItem('c1')]) };
        if (body.continuation === 'c1') return { json: appendActionPage([...specs('a', 25, 25).map(twoRowItem), continuationItem('c2')]) };
        return { json: appendActionPage(specs('a', 5, 50).map(twoRowItem)) };
      },
    });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result.albums).toHaveLength(55);
    expect(f.browseCalls()[1].body.browseId).toBeUndefined();
  });

  it('retries a page that fails with 500 or a network error', async () => {
    let failures = 0;
    const lib = webLibrary(60);
    const f = fakeFetch({
      web: call => {
        if (call.url.includes('ctoken=p1') && failures < 2) {
          failures++;
          return failures === 1 ? { status: 503 } : new Error('socket hang up');
        }
        return lib(call);
      },
    });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result).toMatchObject({ complete: true });
    expect(result.albums).toHaveLength(60);
  });

  it('keeps the albums it has when a later page keeps failing', async () => {
    const lib = webLibrary(100);
    const logs: string[] = [];
    const f = fakeFetch({ web: call => (call.url.includes('ctoken=p2') ? { status: 500 } : lib(call)) });
    const result = await getLibraryAlbums('tok', { retryDelayMs: 0, log: m => logs.push(m), fetchFn: f.fn });
    expect(result).toMatchObject({ client: 'WEB_REMIX', complete: false });
    expect(result.albums).toHaveLength(50);
    expect(logs.join('\n')).toMatch(/page 3 failed/);
  });

  it('stops when YouTube repeats a token or a page adds nothing new', async () => {
    const f = fakeFetch({
      web: ({ url }) => url.includes('ctoken')
        ? { json: gridContinuationPage(specs('loop', 25).map(twoRowItem), 'same') }
        : { json: webFirstPage(specs('loop', 25).map(twoRowItem), 'same') },
    });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result.albums).toHaveLength(25);
    expect(f.browseCalls().length).toBeLessThanOrEqual(3);
  });

  it('stops at the page cap and reports it as incomplete', async () => {
    const f = fakeFetch({ web: webLibrary(1000) });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn, maxPages: 3 });
    expect(result).toMatchObject({ pages: 3, complete: false });
    expect(result.albums).toHaveLength(75);
  });

  it('de-duplicates albums repeated across pages', async () => {
    const f = fakeFetch({
      web: ({ url }) => url.includes('ctoken')
        ? { json: gridContinuationPage(specs('d', 25, 20).map(twoRowItem)) }
        : { json: webFirstPage(specs('d', 25).map(twoRowItem), 'p1') },
    });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result.albums).toHaveLength(45);
  });

  it('falls back to TVHTML5 when WEB_REMIX is refused', async () => {
    const f = fakeFetch({
      web: () => ({ status: 400 }),
      tv: ({ body }) => body.continuation
        ? { json: gridContinuationPage(specs('t', 3, 25).map(tileItem)) }
        : { json: tvFirstPage(specs('t', 25).map(tileItem), 'tv1') },
    });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result).toMatchObject({ client: 'TVHTML5', complete: true });
    expect(result.albums).toHaveLength(28);
  });

  it('falls back to TVHTML5 when the WEB_REMIX response is unreadable or empty', async () => {
    for (const webJson of [{ weird: true }, webFirstPage([])]) {
      const f = fakeFetch({ web: () => ({ json: webJson }), tv: () => ({ json: tvFirstPage(specs('t', 2).map(tileItem)) }) });
      const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
      expect(result.client).toBe('TVHTML5');
      expect(result.albums).toHaveLength(2);
    }
  });

  it('still works when the visitor id page is unreachable', async () => {
    const f = fakeFetch({ home: () => new Error('offline'), web: webLibrary(10) });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result.albums).toHaveLength(10);
    expect(f.browseCalls()[0].headers['X-Goog-Visitor-Id']).toBeUndefined();
  });

  it('throws with the HTTP status when both clients reject the token', async () => {
    const f = fakeFetch({ web: () => ({ status: 401 }), tv: () => ({ status: 401 }) });
    await expect(getLibraryAlbums('bad', { ...silent, fetchFn: f.fn })).rejects.toThrow(/401/);
    // 401 is not retried
    expect(f.browseCalls().filter(c => c.url.includes('googleapis'))).toHaveLength(1);
  });

  it('returns an empty library when both clients agree it is empty', async () => {
    const f = fakeFetch({ web: () => ({ json: webFirstPage([]) }), tv: () => ({ json: tvFirstPage([]) }) });
    const result = await getLibraryAlbums('tok', { ...silent, fetchFn: f.fn });
    expect(result.albums).toEqual([]);
  });
});
