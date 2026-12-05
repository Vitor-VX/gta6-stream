import { Monitor } from 'lucide-react';
import {
  formatQualityLabel,
  resolveEffectiveQuality,
  type StreamQualityMode,
} from '../utils/streamQuality';
import styles from './StreamQualityControl.module.css';

interface StreamQualityControlProps {
  value: StreamQualityMode;
  onChange: (next: StreamQualityMode) => void;
  variant?: 'bar' | 'card' | 'compact';
  label?: string;
}

const QUALITY_OPTIONS: Array<{
  value: StreamQualityMode;
  shortLabel: string;
  barLabel: string;
  cardTitle: string;
  cardHint: string;
}> = [
  {
    value: 'auto',
    shortLabel: 'Auto',
    barLabel: 'Auto (1080p)',
    cardTitle: 'Automático',
    cardHint: '1080p por padrão',
  },
  {
    value: '1080p',
    shortLabel: '1080p',
    barLabel: '1080p',
    cardTitle: '1080p',
    cardHint: 'Full HD nítido',
  },
  {
    value: '720p',
    shortLabel: '720p',
    barLabel: '720p',
    cardTitle: '720p',
    cardHint: 'Mais leve na rede',
  },
];

export function StreamQualityControl({
  value,
  onChange,
  variant = 'bar',
  label = 'Qualidade',
}: StreamQualityControlProps) {
  const effective = resolveEffectiveQuality(value);

  if (variant === 'card') {
    return (
      <div className={styles.cardWrap} role="group" aria-label="Qualidade da transmissão">
        <div className={styles.cardHeader}>
          <span className={styles.cardLabel}>
            <Monitor size={14} className={styles.iconAccent} />
            <span>{label}</span>
          </span>
          <span className={`${styles.effectiveTag} tabular`}>
            Ativa: {value === 'auto' ? `Auto (${effective})` : effective}
          </span>
        </div>

        <div className={styles.cardGrid}>
          {QUALITY_OPTIONS.map((opt) => {
            const active = value === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`${styles.cardOption} ${active ? styles.cardOptionActive : ''}`}
                aria-pressed={active}
                onClick={() => onChange(opt.value)}
              >
                <span className={styles.cardOptTitle}>{opt.cardTitle}</span>
                <span className={styles.cardOptHint}>{opt.cardHint}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${styles.barWrap} ${variant === 'compact' ? styles.barWrapCompact : ''}`}
      role="group"
      aria-label={`Qualidade de vídeo: ${formatQualityLabel(value)}`}
    >
      <span className={styles.barCaption} title="Qualidade de vídeo (Automático usa 1080p)">
        <Monitor size={13} className={styles.iconAccent} />
        <span className={styles.hideLabelCompact}>{label}</span>
      </span>

      <div className={styles.segGroup}>
        {QUALITY_OPTIONS.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              className={`${styles.segBtn} ${active ? styles.segBtnActive : ''}`}
              aria-pressed={active}
              onClick={() => onChange(opt.value)}
              title={
                opt.value === 'auto'
                  ? 'Automático (usa 1080p por padrão)'
                  : `Forçar resolução ${opt.shortLabel}`
              }
            >
              <span className={styles.fullOptLabel}>{opt.barLabel}</span>
              <span className={styles.shortOptLabel}>{opt.shortLabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
