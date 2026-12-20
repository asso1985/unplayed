/**
 * ytmusic-parse.ts
 * Pure parsers for InnerTube responses of the liked-albums library
 * (browseId FEmusic_liked_albums). No network here, so it can be tested
 * against fixtures.
 *
 * Two clients are supported:
 *   - WEB_REMIX (music.youtube.com): items are musicTwoRowItemRenderer inside
 *     a gridRenderer. This is what ytmusicapi uses with TV OAuth tokens, and it
 *     pages through the whole library.
 *   - TVHTML5 (youtubei.googleapis.com): items are tileRenderer inside a
 *     gridRenderer of the selected tab. In April 2026 this client was seen to
 *     return only ~28 albums with no continuation, so it is the fallback.
 *
 * Continuations come in two shapes, and both clients may use either:
 *   - legacy: grid.continuations[0].nextContinuationData.continuation, with
 *     the next page under continuationContents.gridContinuation
 *   - 2025 style: a trailing continuationItemRenderer item, with the next page
 *     under onResponseReceivedActions[].appendContinuationItemsAction
 */

export type ReleaseType = 'Album' | 'EP' | 'Single' | 'Unknown';

export interface YTMAlbum {
  browseId: string;
  title: string;
  artist: string;
  year: string;
  thumbnail: string;
  releaseType: ReleaseType;
}

export interface Continuation {
  token: string;
  /** legacy tokens go in the query string (ctoken) on WEB_REMIX; 2025-style tokens go in the body */
  kind: 'legacy' | 'command';
}

export interface ParsedPage {
  albums: YTMAlbum[];
  continuation: Continuation | null;
  /** false when the response had no recognisable album container at all */
  recognised: boolean;
}

/** Safely pluck a nested value */
export function nav(obj: unknown, ...path: (string | number)[]): unknown {
  let cur = obj;
  for (const key of path) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

const RELEASE_TYPES: ReleaseType[] = ['Album', 'EP', 'Single'];

/** "Album • 2026", "EP • Artist • 2024", "Artist • 2023" → type, artist, year */
export function parseSubtitle(raw: string): { releaseType: ReleaseType; artist: string; year: string } {
  const parts = raw.split('•').map(s => s.trim()).filter(Boolean);
  let releaseType: ReleaseType = 'Unknown';
  let year = '';
  if (parts.length && (RELEASE_TYPES as string[]).includes(parts[0])) {
    releaseType = parts.shift() as ReleaseType;
  }
  if (parts.length && /^\d{4}$/.test(parts[parts.length - 1])) {
    year = parts.pop() as string;
  }
  return { releaseType, artist: parts.join(' • '), year };
}

function textOf(v: unknown): string {
  const simple = str(nav(v, 'simpleText'));
  if (simple) return simple;
  return arr(nav(v, 'runs')).map(r => str(nav(r, 'text'))).join('');
}

function lastThumbnail(thumbnails: unknown): string {
  const list = arr(thumbnails);
  return str(nav(list[list.length - 1], 'url'));
}

/** WEB_REMIX grid item */
export function parseTwoRowItem(item: unknown): YTMAlbum | null {
  const data = nav(item, 'musicTwoRowItemRenderer');
  if (!data) return null;
  const title = str(nav(data, 'title', 'runs', 0, 'text'));
  const browseId =
    str(nav(data, 'title', 'runs', 0, 'navigationEndpoint', 'browseEndpoint', 'browseId')) ||
    str(nav(data, 'navigationEndpoint', 'browseEndpoint', 'browseId'));
  if (!title || !browseId) return null;

  const { releaseType, artist, year } = parseSubtitle(textOf(nav(data, 'subtitle')));
  const thumbnail = lastThumbnail(
    nav(data, 'thumbnailRenderer', 'musicThumbnailRenderer', 'thumbnail', 'thumbnails'),
  );
  return { browseId, title, artist, year, thumbnail, releaseType };
}

/** TVHTML5 grid item */
export function parseTileItem(item: unknown): YTMAlbum | null {
  const tile = nav(item, 'tileRenderer');
  if (!tile) return null;
  const meta = nav(tile, 'metadata', 'tileMetadataRenderer');
  const title = textOf(nav(meta, 'title'));
  const browseId =
    str(nav(meta, 'title', 'runs', 0, 'navigationEndpoint', 'browseEndpoint', 'browseId')) ||
    str(nav(tile, 'onSelectCommand', 'browseEndpoint', 'browseId'));
  if (!title || !browseId) return null;

  const lineText = (i: number) =>
    textOf(nav(meta, 'lines', i, 'lineRenderer', 'items', 0, 'lineItemRenderer', 'text'));
  const artist = lineText(0);
  const { releaseType, year } = parseSubtitle(lineText(1));
  const thumbnail = lastThumbnail(nav(tile, 'header', 'tileHeaderRenderer', 'thumbnail', 'thumbnails'));
  return { browseId, title, artist, year, thumbnail, releaseType };
}

function parseItem(item: unknown): YTMAlbum | null {
  return parseTwoRowItem(item) ?? parseTileItem(item);
}

function isAlbumItem(item: unknown): boolean {
  return nav(item, 'musicTwoRowItemRenderer') != null || nav(item, 'tileRenderer') != null;
}

/** Continuation from a grid node (legacy) or from a trailing item (2025 style) */
export function findContinuation(grid: unknown, items: unknown[]): Continuation | null {
  const legacy = str(nav(grid, 'continuations', 0, 'nextContinuationData', 'continuation'));
  if (legacy) return { token: legacy, kind: 'legacy' };

  const last = items[items.length - 1];
  const command = str(nav(last, 'continuationItemRenderer', 'continuationEndpoint', 'continuationCommand', 'token'));
  if (command) return { token: command, kind: 'command' };

  // continuation tokens may be nested in a commandExecutorCommand list
  const commands = arr(nav(last, 'continuationItemRenderer', 'continuationEndpoint',
    'commandExecutorCommand', 'commands'));
  for (const c of commands) {
    const token = str(nav(c, 'continuationCommand', 'token'));
    if (token) return { token, kind: 'command' };
  }
  return null;
}

/**
 * Depth-first search for the first gridRenderer whose items hold albums.
 * Searching instead of hard-coding the path keeps us working when YouTube
 * wraps the grid in another section or moves the selected tab.
 */
export function findAlbumGrid(root: unknown): unknown {
  const stack: unknown[] = [root];
  let seen = 0;
  while (stack.length && seen < 100_000) {
    const node = stack.pop();
    seen++;
    if (node == null || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const grid = (node as Record<string, unknown>)['gridRenderer'];
    if (grid && arr(nav(grid, 'items')).some(isAlbumItem)) return grid;
    const values = Object.values(node as Record<string, unknown>);
    for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
  }
  return null;
}

/** For TVHTML5, prefer the selected tab's grid so we never read another tab's items */
function findTvSelectedGrid(json: unknown): unknown {
  const tabs = arr(nav(json, 'contents', 'tvBrowseRenderer', 'content', 'tvSecondaryNavRenderer',
    'sections', 0, 'tvSecondaryNavSectionRenderer', 'tabs'));
  for (const tab of tabs) {
    if (nav(tab, 'tabRenderer', 'selected')) {
      return nav(tab, 'tabRenderer', 'content', 'tvSurfaceContentRenderer', 'content', 'gridRenderer') ?? null;
    }
  }
  return null;
}

function parseItems(container: unknown, items: unknown[], recognised: boolean): ParsedPage {
  const albums: YTMAlbum[] = [];
  for (const item of items) {
    const album = parseItem(item);
    if (album) albums.push(album);
  }
  return { albums, continuation: findContinuation(container, items), recognised };
}

/** Parse the first page of FEmusic_liked_albums (either client) */
export function parseFirstPage(json: unknown): ParsedPage {
  const grid = findTvSelectedGrid(json) ?? findAlbumGrid(json);
  if (!grid) {
    // A known page frame with no album grid is an empty library, not a broken response.
    const knownFrame = nav(json, 'contents', 'singleColumnBrowseResultsRenderer') != null ||
      nav(json, 'contents', 'tvBrowseRenderer') != null;
    return { albums: [], continuation: null, recognised: knownFrame };
  }
  return parseItems(grid, arr(nav(grid, 'items')), true);
}

/** Parse a continuation page (either client, either continuation shape) */
export function parseContinuationPage(json: unknown): ParsedPage {
  const gridContinuation = nav(json, 'continuationContents', 'gridContinuation');
  if (gridContinuation) {
    return parseItems(gridContinuation, arr(nav(gridContinuation, 'items')), true);
  }
  for (const action of arr(nav(json, 'onResponseReceivedActions'))) {
    const items = nav(action, 'appendContinuationItemsAction', 'continuationItems');
    if (Array.isArray(items)) return parseItems(null, items, true);
  }
  return { albums: [], continuation: null, recognised: false };
}
