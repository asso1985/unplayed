import { useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useApp } from '@/hooks/useAppState';
import Toast from '@/components/Toast';
import SetupPage from '@/pages/SetupPage';
import AppShell from '@/components/AppShell';
import LibraryPage from '@/pages/LibraryPage';
import SettingsPage from '@/pages/SettingsPage';

export default function App() {
  const { authReady, loadStatus, loadAlbums } = useApp();

  useEffect(() => {
    loadStatus().then(status => {
      if (status.authReady) loadAlbums();
    });
  }, [loadStatus, loadAlbums]);

  // Register the service worker on launch (push registers it too; registering twice is harmless).
  // New deploys are detected by UpdateBanner, not by service-worker updates: the worker
  // only handles push and rarely changes.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  }, []);

  if (authReady === null) {
    return (
      <div style={{ display: 'flex', height: '100dvh', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)' }}>
        <span className="spin" style={{ width: 28, height: 28, margin: 0 }} />
      </div>
    );
  }

  return (
    <>
      <Routes>
        <Route path="/setup" element={
          authReady ? <Navigate to="/" replace /> : <SetupPage />
        } />
        <Route element={
          authReady ? <AppShell /> : <Navigate to="/setup" replace />
        }>
          <Route index element={<LibraryPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toast />
    </>
  );
}
