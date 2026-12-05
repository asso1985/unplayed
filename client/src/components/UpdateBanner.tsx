import { useUpdateCheck } from '@/hooks/useUpdateCheck';

/** Shown at the top of the app when a newer version has been deployed. */
export default function UpdateBanner() {
  const { updateAvailable, reload } = useUpdateCheck();
  if (!updateAvailable) return null;

  return (
    <div className="notice update-notice" role="status">
      <span className="notice-icon">✨</span>
      <span className="notice-body">A new version of Unplayed is available</span>
      <button className="notice-btn" onClick={reload}>Reload</button>
    </div>
  );
}
