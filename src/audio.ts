// All sound effects are synthesized on demand. There are no audio files.
type Sfx = 'shoot' | 'hit' | 'boom' | 'bomb' | 'grab' | 'rescue' | 'mutate' | 'wave' | 'crash'

export class SynthAudio {
  private ctx: AudioContext | null = null
  muted = false

  private context(): AudioContext | null {
    if (this.muted) return null
    if (!this.ctx) {
      const ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!ctor) return null
      this.ctx = new ctor()
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  resume(): void {
    this.context()
  }

  private tone(freq: number, endFreq: number, duration: number, type: OscillatorType, volume: number, delay = 0): void {
    const ctx = this.context()
    if (!ctx) return
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const start = ctx.currentTime + delay
    osc.type = type
    osc.frequency.setValueAtTime(freq, start)
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), start + duration)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    osc.connect(gain).connect(ctx.destination)
    osc.start(start)
    osc.stop(start + duration + 0.02)
  }

  play(sfx: Sfx): void {
    switch (sfx) {
      case 'shoot':
        this.tone(980, 240, 0.11, 'square', 0.045)
        break
      case 'hit':
        this.tone(420, 90, 0.13, 'sawtooth', 0.06)
        break
      case 'boom':
        this.tone(170, 42, 0.32, 'sawtooth', 0.085)
        this.tone(75, 30, 0.4, 'triangle', 0.06, 0.02)
        break
      case 'crash':
        this.tone(260, 35, 0.5, 'square', 0.07)
        break
      case 'bomb':
        this.tone(720, 55, 0.65, 'sawtooth', 0.09)
        this.tone(120, 38, 0.8, 'triangle', 0.08, 0.05)
        break
      case 'grab':
        this.tone(320, 720, 0.18, 'triangle', 0.05)
        break
      case 'rescue':
        this.tone(520, 1050, 0.16, 'sine', 0.07)
        this.tone(780, 1320, 0.18, 'sine', 0.055, 0.1)
        break
      case 'mutate':
        this.tone(180, 65, 0.45, 'square', 0.07)
        break
      case 'wave':
        this.tone(380, 620, 0.18, 'triangle', 0.06)
        this.tone(620, 940, 0.24, 'triangle', 0.06, 0.18)
        break
    }
  }
}
