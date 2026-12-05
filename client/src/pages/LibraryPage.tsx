import { useState, useMemo, useEffect, useCallback } from 'react';
import { useApp } from '@/hooks/useAppState';
import { AlbumSelectionProvider, useAlbumSelection } from '@/hooks/useAlbumSelection';
import { api } from '@/lib/api';
import type { Album } from '@/types';
import NoticeBar from '@/components/NoticeBar';
import AlbumGrid from '@/components/AlbumGrid';
import BulkActionBar from '@/components/BulkActionBar';
import Flex from '@/components/Flex';

type SortOrder = 'newest' | 'oldest' | 'overdue' | 'az';

const SORT_OPTIONS: { value: SortOrder; label: string }[] = [
  { value: 'newest',  label: 'Newest' },
  { value: 'oldest',  label: 'Oldest' },
  { value: 'overdue', label: 'Most overdue' },
  { value: 'az',      label: 'A–Z' },
];

function sortAlbums(albums: Album[], order: SortOrder): Album[] {
  const sorted = [...albums];
  switch (order) {
    case 'newest':  return sorted; // already newest-first from API
    case 'oldest':  return sorted.reverse();
    case 'overdue': return sorted.sort((a, b) => b.ageDays - a.ageDays);
    case 'az':      return sorted.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
  }
}

export default function LibraryPage() {
  return (
    <AlbumSelectionProvider>
      <Library />
    </AlbumSelectionProvider>
  );
}

function Library() {
  const { albums, setAlbums, showToast } = useApp();
  const selection = useAlbumSelection()!;
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [removing, setRemoving] = useState(false);

  const sortedAlbums = useMemo(() => sortAlbums(albums, sortOrder), [albums, sortOrder]);

  // Only count albums still in the library (a sync may have changed the list).
  const selectedIds = useMemo(
    () => albums.filter(a => selection.isSelected(a.id)).map(a => a.id),
    [albums, selection],
  );
  const allSelected = albums.length > 0 && selectedIds.length === albums.length;

  const { selecting, clear, deselect, retain } = selection;

  // A sync can drop albums from the library: forget them, so the bar never shows 0 selected.
  useEffect(() => {
    retain(albums.map(a => a.id));
  }, [albums, retain]);

  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') clear(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selecting, clear]);

  const handleRemove = useCallback(async () => {
    const ids = selectedIds;
    if (!ids.length) return;
    const label = ids.length === 1 ? '1 album' : `${ids.length} albums`;
    if (!confirm(`Stop reminders for ${label} and remove from your library? This cannot be undone.`)) return;

    setRemoving(true);
    try {
      await api.silenceAlbums(ids);
      const gone = new Set(ids);
      setAlbums(prev => prev.filter(a => !gone.has(a.id)));
      // Only deselect what was removed: albums tapped while the request ran stay selected.
      deselect(ids);
      showToast(`✕ Removed ${label}`);
    } catch {
      showToast('Failed to remove albums', 'err');
    } finally {
      setRemoving(false);
    }
  }, [selectedIds, setAlbums, deselect, showToast]);

  return (
    <div className="lib-content">
      <NoticeBar />
      <Flex align="center" justify="space-between" style={{ marginBottom: 14 }}>
        <div className="lib-count">
          {selecting
            ? <><strong>{selectedIds.length}</strong> selected</>
            : <><strong>{albums.length}</strong> albums</>}
        </div>
        {selecting ? (
          <button
            className="select-all"
            onClick={() => (allSelected ? clear() : selection.selectAll(albums.map(a => a.id)))}
          >
            {allSelected ? 'Deselect all' : 'Select all'}
          </button>
        ) : albums.length > 1 && (
          <div className="sort-wrap">
            <svg className="sort-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M2 4h12M4 8h8M6 12h4"/>
            </svg>
            <select
              className="sort-select"
              value={sortOrder}
              onChange={e => setSortOrder(e.target.value as SortOrder)}
            >
              {SORT_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
        )}
      </Flex>
      <AlbumGrid albums={sortedAlbums} />
      {selecting && (
        <BulkActionBar
          count={selectedIds.length}
          busy={removing}
          onCancel={clear}
          onRemove={handleRemove}
        />
      )}
    </div>
  );
}
