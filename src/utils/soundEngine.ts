import type { InteractionCategory } from '../../shared/types';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private volume = 0.65;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
  }

  playInteractionCue(category: InteractionCategory, actionKey: string): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(this.volume * 0.35, now);
    masterGain.connect(ctx.destination);

    if (actionKey === 'sound_lspd_siren') {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.linearRampToValueAtTime(980, now + 0.25);
      osc.frequency.linearRampToValueAtTime(660, now + 0.5);
      osc.frequency.linearRampToValueAtTime(980, now + 0.75);
      masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      osc.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.9);
      return;
    }

    if (actionKey === 'sound_classic_scare') {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'square';
      osc1.frequency.setValueAtTime(190, now);
      osc1.frequency.exponentialRampToValueAtTime(1240, now + 0.14);
      osc2.frequency.setValueAtTime(203, now);
      osc2.frequency.exponentialRampToValueAtTime(1310, now + 0.14);
      masterGain.gain.setValueAtTime(this.volume * 0.45, now);
      masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc1.connect(masterGain);
      osc2.connect(masterGain);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.55);
      osc2.stop(now + 0.55);
      return;
    }

    if (actionKey === 'sound_vice_horn' || actionKey === 'sound_radio_drop') {
      const freqs = actionKey === 'sound_vice_horn' ? [220, 277.18, 329.63] : [392, 493.88, 587.33];
      freqs.forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now);
        osc.connect(masterGain);
        osc.start(now);
        osc.stop(now + 0.45);
      });
      masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      return;
    }

    if (category === 'troll') {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.28);
      masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.3);
      return;
    }

    // Positive support cue
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.07);
      osc.connect(masterGain);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.18);
    });
    masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
  }

  playTurnReadyCue(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(this.volume * 0.3, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    gain.connect(ctx.destination);

    [587.33, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      osc.connect(gain);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.24);
    });
  }
}

export const soundEngine = new SoundEngine();
