/**
 * ytmusic.ts
 * Fetches the user's saved albums (FEmusic_liked_albums) from YouTube Music
 * with the OAuth Bearer token from the TV device flow.
 *
 * Primary path: the WEB_REMIX client on music.youtube.com, the same request
 * ytmusicapi makes with TV OAuth tokens. It pages through the whole library.
 * Fallback: the TVHTML5 client, which we used before. In April 2026 it was
 * seen to stop at ~28 albums with no continuation, so it is only used when
 * WEB_REMIX fails or returns a response we can't read.
 *
 * Paging is defensive: albums are de-duplicated, each page is retried on
 * 429/5xx/network errors, and the loop stops on a repeated token, an empty
 * page, or a hard page cap. If a later page still fails we keep the albums
 * already fetched (sync only ever adds albums) and report complete: false.
 */
import {
  parseContinuationPage,
  parseFirstPage,
  type Continuation,
  type ParsedPage,
  type YTMAlbum,
} from './ytmusic-parse';

export type { ReleaseType, YTMAlbum } from './ytmusic-parse';

export type YTMClient = 'WEB_REMIX' | 'TVHTML5';

export interface YTMLibraryResult {
  albums: YTMAlbum[];
  /** which client produced the albums */
  client: YTMClient;
  pages: number;
  /** false if paging stopped early because a page failed or the page cap was hit */
  complete: boolean;
}

export class YTMHttpError extends Error {
  constructor(public status: number, statusText: string, client: YTMClient) {
    super(`YTM API error (${client}): ${status} ${statusText}`);
  }
}

type FetchFn = typeof fetch;

export interface FetchOptions {
  fetchFn?: FetchFn;
  /** delay between retries, ms; tests pass 0 */
  retryDelayMs?: number;
  maxPages?: number;
  log?: (msg: string) => void;
}

const WEB_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:88.0) Gecko/20100101 Firefox/88.0';
const MUSIC_ORIGIN = 'https://music.youtube.com';
const DEFAULT_MAX_PAGES = 200; // ~25 albums per page → ~5,000 albums
const RETRIES = 2;

function webRemixVersion(now = new Date()): string {
  const d = now.toISOString().slice(0, 10).replace(/-/g, '');
  return `1.${d}.01.00`;
}

function isRetryable(err: unknown): boolean {
  if (err instanceof YTMHttpError) return err.status === 429 || err.status >= 500;
  return true; // network errors, aborted requests, bad JSON
}

async function withRetry<T>(fn: () => Promise<T>, delayMs: number): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === RETRIES) break;
      if (delayMs) await new Promise(r => setTimeout(r, delayMs * 2 ** attempt));
    }
  }
  throw lastErr;
}

/** music.youtube.com wants a visitor id; ytmusicapi reads it from the home page. Best effort. */
async function getVisitorId(fetchFn: FetchFn): Promise<string> {
  try {
    const res = await fetchFn(MUSIC_ORIGIN, { headers: { 'User-Agent': WEB_USER_AGENT } });
    if (!res.ok) return '';
    const html = await res.text();
    const m = html.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

interface ClientAdapter {
  client: YTMClient;
  request(continuation: Continuation | null): Promise<unknown>;
}

function webRemixAdapter(accessToken: string, fetchFn: FetchFn, visitorId: string): ClientAdapter {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': '*/*',
    'User-Agent': WEB_USER_AGENT,
    'Origin': MUSIC_ORIGIN,
    'Authorization': `Bearer ${accessToken}`,
  };
  if (visitorId) headers['X-Goog-Visitor-Id'] = visitorId;
  const context = {
    client: { clientName: 'WEB_REMIX', clientVersion: webRemixVersion(), hl: 'en', gl: 'US' },
    user: {},
  };
  return {
    client: 'WEB_REMIX',
    async request(continuation) {
      let url = `${MUSIC_ORIGIN}/youtubei/v1/browse?alt=json`;
      const body: Record<string, unknown> = { context, browseId: 'FEmusic_liked_albums' };
      if (continuation?.kind === 'legacy') {
        const t = encodeURIComponent(continuation.token);
        url += `&ctoken=${t}&continuation=${t}&type=next`;
      } else if (continuation) {
        delete body['browseId'];
        body['continuation'] = continuation.token;
      }
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { ...headers, 'X-Goog-Request-Time': String(Math.floor(Date.now() / 1000)) },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new YTMHttpError(res.status, res.statusText, 'WEB_REMIX');
      return res.json();
    },
  };
}

function tvAdapter(accessToken: string, fetchFn: FetchFn): ClientAdapter {
  const context = {
    client: { clientName: 'TVHTML5', clientVersion: '7.20240101.00.00', hl: 'en', gl: 'US' },
  };
  return {
    client: 'TVHTML5',
    async request(continuation) {
      const body: Record<string, unknown> = { context, browseId: 'FEmusic_liked_albums' };
      if (continuation) body['continuation'] = continuation.token;
      const res = await fetchFn('https://youtubei.googleapis.com/youtubei/v1/browse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
          'X-Goog-AuthUser': '0',
          'Accept': '*/*',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new YTMHttpError(res.status, res.statusText, 'TVHTML5');
      return res.json();
    },
  };
}

/**
 * Walk every page for one client. Throws if the first page fails or can't be
 * read; a failure on a later page returns what we have with complete: false.
 */
export async function fetchAllPages(
  adapter: ClientAdapter,
  opts: Required<Pick<FetchOptions, 'retryDelayMs' | 'maxPages' | 'log'>>,
): Promise<YTMLibraryResult> {
  const first: ParsedPage = parseFirstPage(
    await withRetry(() => adapter.request(null), opts.retryDelayMs),
  );
  if (!first.recognised) throw new Error(`YTM ${adapter.client}: unrecognised library response`);

  const byId = new Map<string, YTMAlbum>();
  for (const a of first.albums) byId.set(a.browseId, a);

  let continuation = first.continuation;
  const seenTokens = new Set<string>();
  let pages = 1;
  let complete = true;

  while (continuation) {
    if (pages >= opts.maxPages) {
      opts.log(`YTM ${adapter.client}: stopped at page cap (${opts.maxPages})`);
      complete = false;
      break;
    }
    if (seenTokens.has(continuation.token)) break;
    seenTokens.add(continuation.token);

    let page: ParsedPage;
    try {
      const token = continuation;
      page = parseContinuationPage(await withRetry(() => adapter.request(token), opts.retryDelayMs));
    } catch (err) {
      opts.log(`YTM ${adapter.client}: page ${pages + 1} failed, keeping ${byId.size} albums: ${(err as Error).message}`);
      complete = false;
      break;
    }
    pages++;

    const before = byId.size;
    for (const a of page.albums) if (!byId.has(a.browseId)) byId.set(a.browseId, a);
    // A page that adds nothing new means YouTube is looping; stop rather than spin.
    if (byId.size === before && page.continuation) break;
    continuation = page.continuation;
  }

  return { albums: [...byId.values()], client: adapter.client, pages, complete };
}

/** Fetch all saved albums from the user's YT Music library */
export async function getLibraryAlbums(
  accessToken: string,
  options: FetchOptions = {},
): Promise<YTMLibraryResult> {
  const fetchFn = options.fetchFn ?? fetch;
  const opts = {
    retryDelayMs: options.retryDelayMs ?? 1000,
    maxPages: options.maxPages ?? DEFAULT_MAX_PAGES,
    log: options.log ?? ((m: string) => console.warn(m)),
  };

  let webError: unknown;
  try {
    const visitorId = await getVisitorId(fetchFn);
    const result = await fetchAllPages(webRemixAdapter(accessToken, fetchFn, visitorId), opts);
    if (result.albums.length > 0) return result;
    // An empty WEB_REMIX library is suspicious enough to double-check with TV.
    webError = new Error('WEB_REMIX returned no albums');
  } catch (err) {
    webError = err;
  }
  opts.log(`YTM WEB_REMIX failed, falling back to TVHTML5: ${(webError as Error).message}`);

  // If TV also fails, its error is thrown: it carries the HTTP status (401/403)
  // that the cron uses to decide the token is no longer valid.
  return fetchAllPages(tvAdapter(accessToken, fetchFn), opts);
}
