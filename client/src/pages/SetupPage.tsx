import { useState, useEffect, useRef, useCallback } from 'react';
import { useApp } from '@/hooks/useAppState';
import { api } from '@/lib/api';
import Flex from '@/components/Flex';
import LogoMark from '@/components/LogoMark';

type Step = 'ytm' | 'ytm-code';

export default function SetupPage() {
  const { loadStatus, loadAlbums, showToast, setSyncing } = useApp();
  const [step, setStep] = useState<Step>('ytm');
  const [loading, setLoading] = useState(false);
  const [userCode, setUserCode] = useState('');
  const [expiryMin, setExpiryMin] = useState(10);
  const [dots, setDots] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval>>(undefined);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => { clearInterval(pollRef.current); };
  }, []);

  const startPolling = useCallback((interval: number) => {
    let dotCount = 0;
    pollRef.current = setInterval(async () => {
      dotCount = (dotCount + 1) % 4;
      setDots('.'.repeat(dotCount + 1));
      try {
        const result = await api.pollAuth();
        if (result.status === 'approved') {
          clearInterval(pollRef.current);
          showToast('✓ Connected! Syncing library…');
          setSyncing(true);
          // loadStatus sets authReady=true → App.tsx navigates to library
          await loadStatus();
          // Fire first sync immediately so albums appear without waiting for cron
          api.runSync()
            .then(() => loadAlbums())
            .catch(() => loadAlbums())
            .finally(() => setSyncing(false));
        } else if (result.status === 'expired') {
          clearInterval(pollRef.current);
          showToast('Code expired — try again', 'err');
          setStep('ytm');
        }
      } catch { /* ignore poll errors */ }
    }, interval * 1000);
  }, [showToast, loadStatus, loadAlbums, setSyncing]);

  const handleYTMStart = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.startAuth();
      setUserCode(result.userCode);
      setExpiryMin(Math.round(result.expiresIn / 60));
      setStep('ytm-code');
      startPolling(result.interval || 5);
    } catch (e) {
      showToast((e as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }, [showToast, startPolling]);

  return (
    <div id="app">
      <header id="header">
        <Flex align="center" gap={9}>
          <span className="hdr-title">un<em>played</em></span>
        </Flex>
      </header>
      <div id="content">
        <div className="page active">
          <Flex direction="column" align="center" justify="center" className="setup-wrap">
            <LogoMark size={76} className="setup-icon" />
            <h1 className="setup-title">Connect YouTube Music</h1>
            <p className="setup-sub">
              Sign in with the Google account where you like albums.<br />No passwords stored. Ever.
            </p>

            {step === 'ytm' && (
              <div className="setup-card">
                <h3>Connect YouTube Music</h3>
                <ol className="setup-steps">
                  <li>Tap the button below to generate your login code</li>
                  <li>Visit <a href="https://google.com/device" target="_blank" rel="noopener noreferrer">google.com/device</a> on any device</li>
                  <li>Enter the code and sign in with your Google account</li>
                </ol>
                <button className="btn-main" onClick={handleYTMStart} disabled={loading}>
                  {loading ? <><span className="spin"></span> Starting…</> : 'Get login code'}
                </button>
              </div>
            )}

            {step === 'ytm-code' && (
              <div className="setup-card">
                <h3>
                  Enter this code at{' '}
                  <a href="https://google.com/device" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)' }}>
                    google.com/device
                  </a>
                </h3>
                <div className="code-block">
                  <span className="code-val">{userCode}</span>
                  <span className="code-hint">Waiting for sign-in{dots}</span>
                </div>
                <p style={{ fontFamily: "'DM Mono', monospace", fontSize: '10px', color: 'var(--muted)', lineHeight: '1.8' }}>
                  Sign in with the Google account that has your YouTube Music library. Expires in {expiryMin} min.
                </p>
              </div>
            )}

          </Flex>
        </div>
      </div>
    </div>
  );
}
