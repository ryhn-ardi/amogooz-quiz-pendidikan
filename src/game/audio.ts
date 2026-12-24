class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private ensureCtx(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, endFreq: number, dur: number, type: OscillatorType, gainAmt: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);
      }
      gain.gain.setValueAtTime(gainAmt, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch {
      // Ignore audio failures on locked autoplay devices
    }
  }

  shoot(): void {
    this.tone(540, 140, 0.14, 'sawtooth', 0.08);
  }

  hit(): void {
    this.tone(190, 65, 0.18, 'square', 0.09);
  }

  shield(): void {
    this.tone(360, 720, 0.22, 'sine', 0.08);
  }

  doorOpen(): void {
    this.tone(320, 560, 0.18, 'triangle', 0.08);
  }

  doorWarn(): void {
    this.tone(680, 520, 0.08, 'sine', 0.04);
  }

  quizCorrect(): void {
    this.tone(523, 523, 0.1, 'triangle', 0.09);
    setTimeout(() => this.tone(659, 659, 0.12, 'triangle', 0.09), 90);
    setTimeout(() => this.tone(784, 987, 0.2, 'triangle', 0.09), 180);
  }

  quizWrong(): void {
    this.tone(240, 160, 0.24, 'sawtooth', 0.07);
  }

  win(): void {
    [523, 659, 784, 1046].forEach((f, i) => {
      setTimeout(() => this.tone(f, f, 0.22, 'triangle', 0.08), i * 120);
    });
  }

  lose(): void {
    [392, 349, 293, 220].forEach((f, i) => {
      setTimeout(() => this.tone(f, f * 0.96, 0.26, 'sawtooth', 0.06), i * 140);
    });
  }
}

export const soundEngine = new SoundEngine();
