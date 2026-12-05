import { useEffect, useRef, useState } from 'react';
import { adsConfig, loadAdScript, useAdConsent } from './advertising';
import './ads.css';

// Editorial pages only: never mount inside the stream, chat or controls.
export function DisplayAd() {
  const consent = useAdConsent();
  const ref = useRef<HTMLElement>(null);
  const requested = useRef(false);
  const [failed, setFailed] = useState(false);
  const configured = adsConfig.approved && /^ca-pub-\d{16}$/.test(adsConfig.client) && /^\d+$/.test(adsConfig.infoSlot);
  useEffect(() => {
    if (!consent || !configured || failed || requested.current || !ref.current) return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting) || requested.current) return;
      requested.current = true; observer.disconnect();
      void loadAdScript(`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${adsConfig.client}`)
        .then(() => { if (active) (window.adsbygoogle ||= []).push({}); })
        .catch(() => { if (active) setFailed(true); });
    });
    observer.observe(ref.current);
    return () => { active = false; observer.disconnect(); };
  }, [consent, configured, failed]);
  if (!consent || !configured || failed) return null;
  return <aside ref={ref} className="editorial-ad" aria-label="Publicidade">
    <span>Publicidade</span>
    <ins className="adsbygoogle" style={{ display: 'block' }} data-ad-client={adsConfig.client}
      data-ad-slot={adsConfig.infoSlot} data-ad-format="auto" data-full-width-responsive="true" />
  </aside>;
}
