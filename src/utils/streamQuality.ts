import { useCallback, useEffect, useState } from 'react';

export type StreamQualityMode = 'auto' | '1080p' | '720p';
export type EffectiveStreamQuality = '1080p' | '720p';

const STORAGE_KEY = 'ludora_stream_quality';
const CHANGE_EVENT = 'ludora:stream-quality-change';

export function normalizeStreamQuality(raw: unknown): StreamQualityMode {
  if (raw === '720p') return '720p';
  if (raw === '1080p') return '1080p';
  return 'auto';
}

export function getSavedStreamQuality(): StreamQualityMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    return normalizeStreamQuality(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function saveStreamQuality(mode: StreamQualityMode): void {
  const normalized = normalizeStreamQuality(mode);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, normalized);
  } catch {
    // ignore storage quota / privacy mode errors
  }
  window.dispatchEvent(new CustomEvent<StreamQualityMode>(CHANGE_EVENT, { detail: normalized }));
}

/**
 * Resolves the effective resolution for playback/rendering.
 * Automatic defaults to 1080p as requested; users can switch to 720p anytime.
 */
export function resolveEffectiveQuality(mode: StreamQualityMode): EffectiveStreamQuality {
  return mode === '720p' ? '720p' : '1080p';
}

export function getQualityTargetHeight(mode: StreamQualityMode): number {
  return resolveEffectiveQuality(mode) === '720p' ? 720 : 1080;
}

export function formatQualityLabel(mode: StreamQualityMode): string {
  if (mode === '720p') return '720p';
  if (mode === '1080p') return '1080p';
  return 'Auto (1080p)';
}

export function useStreamQuality(): [StreamQualityMode, (next: StreamQualityMode) => void] {
  const [quality, setQualityState] = useState<StreamQualityMode>(getSavedStreamQuality);

  useEffect(() => {
    const onCustom = (event: Event) => {
      const custom = event as CustomEvent<StreamQualityMode>;
      setQualityState(normalizeStreamQuality(custom.detail));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        setQualityState(normalizeStreamQuality(event.newValue));
      }
    };
    window.addEventListener(CHANGE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setQuality = useCallback((next: StreamQualityMode) => {
    const normalized = normalizeStreamQuality(next);
    setQualityState(normalized);
    saveStreamQuality(normalized);
  }, []);

  return [quality, setQuality];
}
