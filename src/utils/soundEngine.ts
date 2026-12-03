class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private volume = 0.75;
  private unlocked = false;

  private getAudioContextClass(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    return (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
      null
    );
  }

  async unlock(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const AudioCtx = this.getAudioContextClass();
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return false;
      }
    }

    if (!this.unlocked && this.ctx.state === 'running') {
      try {
        const buffer = this.ctx.createBuffer(1, 1, 22050);
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.ctx.destination);
        source.start(0);
        this.unlocked = true;
      } catch {
        return false;
      }
    }
    return this.ctx.state === 'running';
  }

  private async ensureReadyContext(): Promise<AudioContext | null> {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = this.getAudioContextClass();
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return null;
      }
    }
    return this.ctx.state === 'running' ? this.ctx : null;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
  }

  async playTurnReadyCue(): Promise<boolean> {
    const ctx = await this.ensureReadyContext();
    if (!ctx) return false;
    const now = ctx.currentTime + 0.01;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(this.volume * 0.42, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    gain.connect(ctx.destination);

    [587.33, 783.99, 1046.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      osc.connect(gain);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });
    return true;
  }

  async playTurnClaimedCue(): Promise<boolean> {
    const ctx = await this.ensureReadyContext();
    if (!ctx) return false;
    const now = ctx.currentTime + 0.01;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(this.volume * 0.36, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    gain.connect(ctx.destination);

    [659.25, 987.77].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.085);
      osc.connect(gain);
      osc.start(now + idx * 0.085);
      osc.stop(now + idx * 0.085 + 0.2);
    });
    return true;
  }

  async playTurnEndedCue(): Promise<boolean> {
    const ctx = await this.ensureReadyContext();
    if (!ctx) return false;
    const now = ctx.currentTime + 0.01;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(this.volume * 0.34, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.54);
    gain.connect(ctx.destination);

    [523.25, 392.0].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      osc.connect(gain);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.26);
    });
    return true;
  }

  playJoinQueueCue(): void {
    void this.ensureReadyContext().then((ctx) => {
      if (!ctx) return;
      const now = ctx.currentTime + 0.01;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(this.volume * 0.26, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.14);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.22);
    });
  }

  playPaymentSuccessCue(): void {
    void this.ensureReadyContext().then((ctx) => {
      if (!ctx) return;
      const now = ctx.currentTime + 0.01;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(this.volume * 0.36, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
      gain.connect(ctx.destination);

      [659.25, 880, 1318.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        osc.connect(gain);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.2);
      });
    });
  }

  playChatNotifyCue(): void {
    void this.ensureReadyContext().then((ctx) => {
      if (!ctx) return;
      const now = ctx.currentTime + 0.01;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(this.volume * 0.14, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, now);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.13);
    });
  }

  playPacketLossCue(): void {
    void this.ensureReadyContext().then((ctx) => {
      if (!ctx) return;
      const now = ctx.currentTime + 0.01;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(this.volume * 0.22, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(310, now);
      osc.frequency.linearRampToValueAtTime(220, now + 0.18);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.26);
    });
  }
}

export const soundEngine = new SoundEngine();
