import { describe, expect, it } from 'vitest';
import {
  findContinuation,
  parseContinuationPage,
  parseFirstPage,
  parseSubtitle,
  parseTileItem,
  parseTwoRowItem,
} from '../src/ytmusic-parse';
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

describe('parseSubtitle', () => {
  it('reads type, artist and year', () => {
    expect(parseSubtitle('Album • Radiohead • 1997')).toEqual({ releaseType: 'Album', artist: 'Radiohead', year: '1997' });
  });
  it('reads EP and Single', () => {
    expect(parseSubtitle('EP • 2024').releaseType).toBe('EP');
    expect(parseSubtitle('Single • 2023')).toEqual({ releaseType: 'Single', artist: '', year: '2023' });
  });
  it('treats an unknown first part as the artist', () => {
    expect(parseSubtitle('Daft Punk • 2001')).toEqual({ releaseType: 'Unknown', artist: 'Daft Punk', year: '2001' });
  });
  it('keeps multiple artists and copes with no year', () => {
    expect(parseSubtitle('Album • Jay-Z & Kanye West')).toEqual({ releaseType: 'Album', artist: 'Jay-Z & Kanye West', year: '' });
  });
  it('handles empty input', () => {
    expect(parseSubtitle('')).toEqual({ releaseType: 'Unknown', artist: '', year: '' });
  });
});

describe('parseTwoRowItem (WEB_REMIX)', () => {
  it('parses a full album item', () => {
    const item = twoRowItem({ id: 'MPREb_ok', title: 'OK Computer', artist: 'Radiohead', type: 'Album', year: '1997' });
    expect(parseTwoRowItem(item)).toEqual({
      browseId: 'MPREb_ok',
      title: 'OK Computer',
      artist: 'Radiohead',
      year: '1997',
      thumbnail: 'https://lh3.googleusercontent.com/MPREb_ok=w544',
      releaseType: 'Album',
    });
  });
  it('rejects items without a browseId or title', () => {
    const item = twoRowItem({ id: 'MPREb_x' }) as any;
    delete item.musicTwoRowItemRenderer.title.runs[0].navigationEndpoint;
    delete item.musicTwoRowItemRenderer.navigationEndpoint;
    expect(parseTwoRowItem(item)).toBeNull();
    expect(parseTwoRowItem({ musicTwoRowItemRenderer: {} })).toBeNull();
    expect(parseTwoRowItem({ somethingElse: {} })).toBeNull();
  });
  it('falls back to the item navigationEndpoint for the browseId', () => {
    const item = twoRowItem({ id: 'MPREb_nav' }) as any;
    delete item.musicTwoRowItemRenderer.title.runs[0].navigationEndpoint;
    expect(parseTwoRowItem(item)?.browseId).toBe('MPREb_nav');
  });
  it('survives a missing thumbnail and subtitle', () => {
    const item = twoRowItem({ id: 'MPREb_bare' }) as any;
    delete item.musicTwoRowItemRenderer.thumbnailRenderer;
    delete item.musicTwoRowItemRenderer.subtitle;
    expect(parseTwoRowItem(item)).toMatchObject({ browseId: 'MPREb_bare', thumbnail: '', artist: '', releaseType: 'Unknown' });
  });
});

describe('parseTileItem (TVHTML5)', () => {
  it('parses a tile', () => {
    expect(parseTileItem(tileItem({ id: 'MPREb_t', title: 'Kid A', artist: 'Radiohead', type: 'EP', year: '2000' }))).toEqual({
      browseId: 'MPREb_t',
      title: 'Kid A',
      artist: 'Radiohead',
      year: '2000',
      thumbnail: 'https://lh3.googleusercontent.com/MPREb_t=w544',
      releaseType: 'EP',
    });
  });
});

describe('findContinuation', () => {
  it('reads a legacy grid token', () => {
    expect(findContinuation({ continuations: [{ nextContinuationData: { continuation: 'abc' } }] }, [])).toEqual({ token: 'abc', kind: 'legacy' });
  });
  it('reads a trailing continuationItemRenderer', () => {
    expect(findContinuation({}, [twoRowItem({ id: 'a' }), continuationItem('next')])).toEqual({ token: 'next', kind: 'command' });
  });
  it('reads a token nested in commandExecutorCommand', () => {
    const item = {
      continuationItemRenderer: {
        continuationEndpoint: {
          commandExecutorCommand: {
            commands: [{ playlistVotingRefreshPopupCommand: {} }, { continuationCommand: { token: 'nested', request: 'CONTINUATION_REQUEST_TYPE_BROWSE' } }],
          },
        },
      },
    };
    expect(findContinuation(null, [item])).toEqual({ token: 'nested', kind: 'command' });
  });
  it('returns null at the end of the library', () => {
    expect(findContinuation({}, [twoRowItem({ id: 'a' })])).toBeNull();
  });
});

describe('parseFirstPage', () => {
  it('finds the WEB_REMIX grid inside itemSectionRenderer and its token', () => {
    const page = parseFirstPage(webFirstPage(specs('a', 25).map(twoRowItem), 'tok1'));
    expect(page.recognised).toBe(true);
    expect(page.albums).toHaveLength(25);
    expect(page.albums[0].browseId).toBe('MPREb_a0');
    expect(page.continuation).toEqual({ token: 'tok1', kind: 'legacy' });
  });
  it('finds the grid in the older layout without itemSectionRenderer', () => {
    const json = {
      contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: {
        contents: [{ gridRenderer: { items: specs('b', 3).map(twoRowItem) } }],
      } } } }] } },
    };
    const page = parseFirstPage(json);
    expect(page.albums.map(a => a.browseId)).toEqual(['MPREb_b0', 'MPREb_b1', 'MPREb_b2']);
    expect(page.continuation).toBeNull();
  });
  it('reads a 2025-style trailing continuation on the first page', () => {
    const page = parseFirstPage(webFirstPage([...specs('c', 2).map(twoRowItem), continuationItem('cmd1')]));
    expect(page.albums).toHaveLength(2);
    expect(page.continuation).toEqual({ token: 'cmd1', kind: 'command' });
  });
  it('reads only the selected TVHTML5 tab', () => {
    const page = parseFirstPage(tvFirstPage(specs('tv', 4).map(tileItem), 'tvtok', specs('pl', 2).map(tileItem)));
    expect(page.albums.map(a => a.browseId)).toEqual(['MPREb_tv0', 'MPREb_tv1', 'MPREb_tv2', 'MPREb_tv3']);
    expect(page.continuation).toEqual({ token: 'tvtok', kind: 'legacy' });
  });
  it('treats an empty library as recognised with no albums', () => {
    // An empty library has the usual page frame but no album grid.
    const page = parseFirstPage(webFirstPage([]));
    expect(page).toEqual({ albums: [], continuation: null, recognised: true });
    expect(parseFirstPage(tvFirstPage([])).recognised).toBe(true);
  });
  it('flags a response with no album grid as unrecognised', () => {
    expect(parseFirstPage({ contents: { somethingNew: {} } })).toEqual({ albums: [], continuation: null, recognised: false });
    expect(parseFirstPage(null).recognised).toBe(false);
  });
});

describe('parseContinuationPage', () => {
  it('parses gridContinuation with a next token', () => {
    const page = parseContinuationPage(gridContinuationPage(specs('d', 25).map(twoRowItem), 'tok2'));
    expect(page.albums).toHaveLength(25);
    expect(page.continuation).toEqual({ token: 'tok2', kind: 'legacy' });
  });
  it('parses the last gridContinuation page', () => {
    const page = parseContinuationPage(gridContinuationPage(specs('e', 7).map(twoRowItem)));
    expect(page.albums).toHaveLength(7);
    expect(page.continuation).toBeNull();
  });
  it('parses appendContinuationItemsAction pages', () => {
    const page = parseContinuationPage(appendActionPage([...specs('f', 3).map(twoRowItem), continuationItem('cmd2')]));
    expect(page.albums).toHaveLength(3);
    expect(page.continuation).toEqual({ token: 'cmd2', kind: 'command' });
  });
  it('parses TVHTML5 tile continuations', () => {
    const page = parseContinuationPage(gridContinuationPage(specs('g', 2).map(tileItem)));
    expect(page.albums.map(a => a.browseId)).toEqual(['MPREb_g0', 'MPREb_g1']);
  });
  it('flags an unknown continuation shape', () => {
    expect(parseContinuationPage({}).recognised).toBe(false);
  });
});
