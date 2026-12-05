import { useEffect, useState } from 'react';

const env = import.meta.env || {};
export const adsConfig = {
  approved: env.VITE_GOOGLE_ADS_APPROVED === 'true',
  client: (env.VITE_ADSENSE_CLIENT || '').trim(),
  infoSlot: (env.VITE_ADSENSE_INFO_SLOT || '').trim(),
  videoTag: (env.VITE_IMA_AD_TAG_URL || '').trim(),
  cmpScript: (env.VITE_CERTIFIED_CMP_SCRIPT_URL || '').trim(),
};
export const optOutKey = 'ludora_ads_opt_out';
export interface ConsentData {
  listenerId?: number; eventStatus?: string; cmpStatus?: string;
  gdprApplies?: boolean; tcString?: string;
  purpose?: { consents?: Record<number, boolean> };
  vendor?: { consents?: Record<number, boolean> };
}
declare global {
  interface Window {
    __tcfapi?: (command: string, version: number, callback: (data: ConsentData, success: boolean) => void, parameter?: number) => void;
    adsbygoogle?: object[];
  }
}
export function hasAdConsent(data: ConsentData, success: boolean): boolean {
  if (!success || data.cmpStatus !== 'loaded' || !['tcloaded', 'useractioncomplete'].includes(data.eventStatus || '')) return false;
  if (data.gdprApplies === false) return true;
  return data.gdprApplies === true && !!data.tcString && data.vendor?.consents?.[755] === true
    && [1, 3, 4].every(id => data.purpose?.consents?.[id] === true);
}
export function isOptedOut(): boolean {
  try { return localStorage.getItem(optOutKey) === 'true'; } catch { return true; }
}
export function httpsUrl(value: string): boolean {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}
const scripts = new Map<string, Promise<void>>();
export function loadAdScript(src: string): Promise<void> {
  if (!httpsUrl(src)) return Promise.reject(new Error('HTTPS required'));
  if (!scripts.has(src)) scripts.set(src, new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src; script.async = true; script.crossOrigin = 'anonymous';
    const timeout = window.setTimeout(() => { script.remove(); reject(new Error('Script timeout')); }, 8000);
    script.onload = () => { clearTimeout(timeout); resolve(); };
    script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('Script unavailable')); };
    document.head.appendChild(script);
  }));
  return scripts.get(src)!;
}
// Fail closed until a configured certified CMP publishes a completed TCF decision.
// A local opt-out only suppresses ads; it never overrides the CMP.
export function useAdConsent(): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (!adsConfig.approved || isOptedOut()) return;
    let active = true, attached = false;
    let listenerId: number | undefined;
    if (httpsUrl(adsConfig.cmpScript)) void loadAdScript(adsConfig.cmpScript).catch(() => {});
    const attach = () => {
      if (!active || attached || !window.__tcfapi) return;
      attached = true;
      window.__tcfapi('addEventListener', 2, (data, success) => {
        listenerId = data?.listenerId;
        if (active) setAllowed(!isOptedOut() && hasAdConsent(data || {}, success));
        else if (listenerId !== undefined) window.__tcfapi?.('removeEventListener', 2, () => {}, listenerId);
      });
    };
    attach();
    const timer = window.setInterval(attach, 500);
    const stop = window.setTimeout(() => clearInterval(timer), 15000);
    return () => {
      active = false; clearInterval(timer); clearTimeout(stop);
      if (listenerId !== undefined) window.__tcfapi?.('removeEventListener', 2, () => {}, listenerId);
    };
  }, []);
  return allowed;
}
