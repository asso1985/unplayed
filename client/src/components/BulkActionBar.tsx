import { createPortal } from 'react-dom';

interface Props {
  count: number;
  busy: boolean;
  onCancel: () => void;
  onRemove: () => void;
}

/**
 * Bottom bar shown in bulk-select mode, on top of the tab bar: Cancel and Remove side by side.
 * Rendered into <body>: iOS Safari clips position:fixed elements to a scrolling ancestor,
 * and #content scrolls and ends above the tab bar, so inside it the bar is never visible.
 */
export default function BulkActionBar({ count, busy, onCancel, onRemove }: Props) {
  return createPortal(
    <div className="bulk-bar" role="toolbar" aria-label="Selected albums">
      <button className="bulk-btn bulk-cancel" onClick={onCancel} disabled={busy}>
        Cancel
      </button>
      <button className="bulk-btn bulk-remove" onClick={onRemove} disabled={busy || count === 0}>
        {busy ? <span className="spin" /> : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
          </svg>
        )}
        Remove {count}
      </button>
    </div>,
    document.body,
  );
}
