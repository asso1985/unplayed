/**
 * Builders for InnerTube FEmusic_liked_albums responses, shaped after real
 * WEB_REMIX and TVHTML5 responses (and ytmusicapi's parser paths).
 */

export interface AlbumSpec {
  id: string;
  title?: string;
  artist?: string;
  type?: 'Album' | 'EP' | 'Single';
  year?: string;
}

const thumbs = (id: string) => [
  { url: `https://lh3.googleusercontent.com/${id}=w60`, width: 60, height: 60 },
  { url: `https://lh3.googleusercontent.com/${id}=w544`, width: 544, height: 544 },
];

export function twoRowItem(a: AlbumSpec) {
  const subtitleRuns: unknown[] = [];
  if (a.type) subtitleRuns.push({ text: a.type }, { text: ' • ' });
  subtitleRuns.push({
    text: a.artist ?? `Artist ${a.id}`,
    navigationEndpoint: { browseEndpoint: { browseId: `UC${a.id}` } },
  });
  if (a.year) subtitleRuns.push({ text: ' • ' }, { text: a.year });
  return {
    musicTwoRowItemRenderer: {
      thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: thumbs(a.id) } } },
      title: {
        runs: [{
          text: a.title ?? `Title ${a.id}`,
          navigationEndpoint: { browseEndpoint: { browseId: a.id } },
        }],
      },
      subtitle: { runs: subtitleRuns },
      navigationEndpoint: { browseEndpoint: { browseId: a.id } },
    },
  };
}

export function tileItem(a: AlbumSpec) {
  return {
    tileRenderer: {
      header: { tileHeaderRenderer: { thumbnail: { thumbnails: thumbs(a.id) } } },
      metadata: {
        tileMetadataRenderer: {
          title: {
            runs: [{
              text: a.title ?? `Title ${a.id}`,
              navigationEndpoint: { browseEndpoint: { browseId: a.id } },
            }],
          },
          lines: [
            { lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: a.artist ?? `Artist ${a.id}` } } }] } },
            { lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: [a.type, a.year].filter(Boolean).join(' • ') } } }] } },
          ],
        },
      },
    },
  };
}

export const legacyContinuations = (token: string) => [{ nextContinuationData: { continuation: token, clickTrackingParams: 'x' } }];

export const continuationItem = (token: string) => ({
  continuationItemRenderer: {
    trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN',
    continuationEndpoint: { continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' } },
  },
});

/** WEB_REMIX first page, grid wrapped in an itemSectionRenderer like the current layout */
export function webFirstPage(items: unknown[], token?: string) {
  return {
    responseContext: {},
    contents: {
      singleColumnBrowseResultsRenderer: {
        tabs: [{
          tabRenderer: {
            content: {
              sectionListRenderer: {
                contents: [
                  { musicSideAlignedItemRenderer: { startItems: [] } },
                  {
                    itemSectionRenderer: {
                      contents: [{
                        gridRenderer: {
                          items,
                          ...(token ? { continuations: legacyContinuations(token) } : {}),
                        },
                      }],
                    },
                  },
                ],
              },
            },
          },
        }],
      },
    },
  };
}

export function gridContinuationPage(items: unknown[], token?: string) {
  return {
    continuationContents: {
      gridContinuation: { items, ...(token ? { continuations: legacyContinuations(token) } : {}) },
    },
  };
}

export function appendActionPage(items: unknown[]) {
  return {
    onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }],
  };
}

/** TVHTML5 first page: one tab per library section, Albums selected */
export function tvFirstPage(items: unknown[], token?: string, otherTabItems: unknown[] = []) {
  const tab = (title: string, selected: boolean, tabItems: unknown[], t?: string) => ({
    tabRenderer: {
      title,
      selected,
      content: {
        tvSurfaceContentRenderer: {
          content: {
            gridRenderer: { items: tabItems, ...(t ? { continuations: legacyContinuations(t) } : {}) },
          },
        },
      },
    },
  });
  return {
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSecondaryNavRenderer: {
            sections: [{
              tvSecondaryNavSectionRenderer: {
                tabs: [tab('Playlists', false, otherTabItems), tab('Albums', true, items, token)],
              },
            }],
          },
        },
      },
    },
  };
}

export const specs = (prefix: string, n: number, start = 0): AlbumSpec[] =>
  Array.from({ length: n }, (_, i) => ({ id: `MPREb_${prefix}${start + i}`, type: 'Album', year: '2020' }));
