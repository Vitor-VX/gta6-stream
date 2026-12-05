import { useEffect, useRef, useState, type RefObject } from 'react';
import { adsConfig, httpsUrl, loadAdScript, useAdConsent } from './advertising';
import './ads.css';

interface Manager {
  addEventListener(type: string, callback: (event: { getAd(): { isLinear(): boolean } | null }) => void): void;
  init(width: number, height: number, mode: string): void;
  resize(width: number, height: number, mode: string): void;
  start(): void; destroy(): void;
}
interface ImaApi {
  AdDisplayContainer: new (element: HTMLElement, video: HTMLVideoElement) => { initialize(): void; destroy(): void };
  AdsLoader: new (container: object) => { addEventListener(type: string, callback: (event: { getAdsManager(video: HTMLVideoElement): Manager }) => void): void; requestAds(request: object): void; destroy(): void };
  AdsRequest: new () => { adTagUrl: string; linearAdSlotWidth: number; linearAdSlotHeight: number; nonLinearAdSlotWidth: number; nonLinearAdSlotHeight: number; setAdWillAutoPlay(value: boolean): void; setAdWillPlayMuted(value: boolean): void; setContinuousPlayback(value: boolean): void };
  AdsManagerLoadedEvent: { Type: { ADS_MANAGER_LOADED: string } };
  AdErrorEvent: { Type: { AD_ERROR: string } };
  AdEvent: { Type: { CONTENT_RESUME_REQUESTED: string; ALL_ADS_COMPLETED: string; STARTED: string; LOADED: string } };
  ViewMode: { NORMAL: string };
}
declare global { interface Window { google?: { ima?: ImaApi } } }

export function VideoPreroll({ videoRef, enabled, onComplete }: {
  videoRef: RefObject<HTMLVideoElement | null>; enabled: boolean; onComplete: () => void;
}) {
  const consent = useAdConsent();
  const canRequest = enabled && consent && adsConfig.approved && httpsUrl(adsConfig.videoTag);
  const slot = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const completeRef = useRef(onComplete); completeRef.current = onComplete;
  const cleanup = useRef<() => void>(() => {});
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const finish = () => {
    if (done.current) return;
    done.current = true; cleanup.current(); completeRef.current();
  };
  useEffect(() => {
    if (!canRequest) { if (playing || loading) finish(); return; }
    let active = true;
    void loadAdScript('https://imasdk.googleapis.com/js/sdkloader/ima3.js')
      .then(() => { if (active) setReady(!!window.google?.ima); }).catch(() => {});
    return () => { active = false; };
  }, [canRequest, playing, loading]);
  useEffect(() => { done.current = false; return () => { done.current = true; cleanup.current(); }; }, []);
  const start = () => {
    if (done.current || playing || loading) return;
    const ima = window.google?.ima, video = videoRef.current, element = slot.current;
    if (!canRequest || !ready || !ima || !video || !element) { finish(); return; }
    setLoading(true);
    let manager: Manager | undefined;
    let loader: InstanceType<ImaApi['AdsLoader']> | undefined;
    let display: InstanceType<ImaApi['AdDisplayContainer']> | undefined;
    let resize: ResizeObserver | undefined;
    let timer = 0;
    cleanup.current = () => {
      clearTimeout(timer); resize?.disconnect();
      manager?.destroy(); loader?.destroy(); display?.destroy();
    };
    try {
      display = new ima.AdDisplayContainer(element, video);
      display.initialize(); // Synchronous inside the Play gesture, including mobile.
      loader = new ima.AdsLoader(display);
      loader.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, finish);
      loader.addEventListener(ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED, event => {
        if (done.current) return;
        try {
          manager = event.getAdsManager(video);
          manager.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, finish);
          manager.addEventListener(ima.AdEvent.Type.CONTENT_RESUME_REQUESTED, finish);
          manager.addEventListener(ima.AdEvent.Type.ALL_ADS_COMPLETED, finish);
          manager.addEventListener(ima.AdEvent.Type.LOADED, event => {
            if (!event.getAd()?.isLinear()) finish();
          });
          manager.addEventListener(ima.AdEvent.Type.STARTED, () => {
            clearTimeout(timer); setLoading(false); setPlaying(true);
          });
          manager.init(element.clientWidth, element.clientHeight, ima.ViewMode.NORMAL);
          resize = new ResizeObserver(() => manager?.resize(element.clientWidth, element.clientHeight, ima.ViewMode.NORMAL));
          resize.observe(element);
          manager.start();
        } catch { finish(); }
      });
      const request = new ima.AdsRequest();
      request.adTagUrl = adsConfig.videoTag;
      request.linearAdSlotWidth = element.clientWidth; request.linearAdSlotHeight = element.clientHeight;
      request.nonLinearAdSlotWidth = element.clientWidth; request.nonLinearAdSlotHeight = element.clientHeight;
      request.setAdWillAutoPlay(false); request.setAdWillPlayMuted(video.muted || video.volume === 0);
      request.setContinuousPlayback(false);
      timer = window.setTimeout(finish, 8000); // Loading watchdog, not a forced viewing timer.
      loader.requestAds(request);
    } catch { finish(); }
  };
  return <div className="preroll-shell">
    <div ref={slot} className="preroll-sdk" aria-label="Anúncio em vídeo" />
    {!playing && !loading && <div className="preroll-start">
      <h2>Transmissão ao vivo</h2>
      <p>{canRequest && ready ? 'Um anúncio em vídeo pode ser exibido antes da transmissão.' : 'Assista à transmissão e acompanhe a comunidade.'}</p>
      <button onClick={start}>Dar play na live</button>
      <a href="/privacidade">Privacidade e publicidade</a>
    </div>}
    {loading && <div className="preroll-loading" role="status">Preparando vídeo… <button onClick={finish}>Continuar para a live</button></div>}
  </div>;
}
