import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface AlbumSelection {
  /** True while the library is in bulk-select mode. */
  selecting: boolean;
  selected: ReadonlySet<string>;
  isSelected: (id: string) => boolean;
  /** Enters select mode with this album selected (long press). */
  startWith: (id: string) => void;
  /** Adds or removes an album. Leaving no album selected exits select mode. */
  toggle: (id: string) => void;
  selectAll: (ids: string[]) => void;
  clear: () => void;
}

const SelectionContext = createContext<AlbumSelection | null>(null);

export function AlbumSelectionProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const startWith = useCallback((id: string) => {
    setSelected(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);

  const toggle = useCallback((id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAll = useCallback((ids: string[]) => setSelected(new Set(ids)), []);
  const clear = useCallback(() => setSelected(new Set()), []);

  const value = useMemo<AlbumSelection>(() => ({
    selecting: selected.size > 0,
    selected,
    isSelected: (id: string) => selected.has(id),
    startWith,
    toggle,
    selectAll,
    clear,
  }), [selected, startWith, toggle, selectAll, clear]);

  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

/** Returns null outside the library page, where bulk selection is not available. */
export function useAlbumSelection(): AlbumSelection | null {
  return useContext(SelectionContext);
}
