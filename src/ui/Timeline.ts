import type { VoiceAnalysis } from '../audio/analyze';
import { noteName } from '../planet/traits';

/**
 * The recording laid out in time: pitch as a line (on a semitone scale),
 * loudness as a soft band, pauses as water, syllables as ticks, and a
 * playhead that follows the audio while the planet grows.
 */
export class Timeline {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly readout: HTMLElement;
  private analysis: VoiceAnalysis | null = null;
  private colors = { pitch: '#ffd08a', water: '#3a7bd5', land: '#8ccf7e' };
  private playhead: number | null = null;
  private hoverX: number | null = null;

  constructor(canvas: HTMLCanvasElement, readout: HTMLElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.readout = readout;
    new ResizeObserver(() => {
      this.draw();
    }).observe(canvas);
    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      this.hoverX = (e.clientX - rect.left) / rect.width;
      this.draw();
    });
    canvas.addEventListener('pointerleave', () => {
      this.hoverX = null;
      this.draw();
    });
  }

  set(analysis: VoiceAnalysis, colors: { pitch: string; water: string; land: string }): void {
    this.analysis = analysis;
    this.colors = colors;
    this.canvas.setAttribute('aria-label', describe(analysis));
    this.draw();
  }

  setPlayhead(seconds: number | null): void {
    this.playhead = seconds;
    this.draw();
  }

  draw(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    const a = this.analysis;
    if (!a || !a.pitch) return;
    const top = 8 * dpr;
    const bottom = h - 16 * dpr;
    const x = (t: number): number => (t / a.duration) * w;

    // Pauses: the seas they became.
    ctx.fillStyle = this.colors.water;
    ctx.globalAlpha = 0.28;
    for (const p of a.pauses) ctx.fillRect(x(p.start), top, x(p.end) - x(p.start), bottom - top);
    ctx.globalAlpha = 1;

    // Loudness band.
    const { levels, pitch, speech } = a.frames;
    const lo = a.levelThreshold - 6;
    const hi = a.levelPeak + 3;
    ctx.beginPath();
    ctx.moveTo(0, bottom);
    for (let i = 0; i < levels.length; i++) {
      const v = Math.min(1, Math.max(0, (levels[i]! - lo) / (hi - lo)));
      ctx.lineTo(x((i + 0.5) * a.hop), bottom - v * (bottom - top) * 0.45);
    }
    ctx.lineTo(w, bottom);
    ctx.closePath();
    ctx.fillStyle = this.colors.land;
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.globalAlpha = 1;

    // Pitch, on a log (semitone) axis spanning the voice's range.
    const minHz = a.pitch.minHz / 1.06;
    const maxHz = a.pitch.maxHz * 1.06;
    const y = (hz: number): number => bottom - (Math.log(hz / minHz) / Math.log(maxHz / minHz)) * (bottom - top);
    ctx.strokeStyle = this.colors.pitch;
    ctx.lineWidth = 2 * dpr;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let drawing = false;
    for (let i = 0; i < pitch.length; i++) {
      const f = pitch[i]!;
      if (f > 0 && speech[i]) {
        const px = x((i + 0.5) * a.hop);
        const py = y(f);
        if (drawing) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        drawing = true;
      } else drawing = false;
    }
    ctx.stroke();

    // Syllables.
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (const s of a.syllables) ctx.fillRect(x(s) - dpr * 0.5, bottom + 4 * dpr, dpr, 6 * dpr);

    // Pitch labels.
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = `${11 * dpr}px system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(`${Math.round(a.pitch.maxHz)} Hz`, 4 * dpr, top);
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${Math.round(a.pitch.minHz)} Hz`, 4 * dpr, bottom);

    if (this.playhead !== null) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(x(this.playhead) - dpr, top - 4 * dpr, 2 * dpr, bottom - top + 8 * dpr);
    }

    if (this.hoverX !== null) {
      const t = this.hoverX * a.duration;
      const i = Math.min(pitch.length - 1, Math.max(0, Math.floor(t / a.hop)));
      const f = pitch[i]!;
      const inPause = a.pauses.some((p) => t >= p.start && t < p.end);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(this.hoverX * w - dpr * 0.5, top, dpr, bottom - top);
      this.readout.textContent = `${t.toFixed(2)} s · ${
        f > 0 ? `${Math.round(f)} Hz (${noteName(f)})` : inPause ? 'pause' : speech[i] ? 'unvoiced' : 'silence'
      } · ${levels[i]!.toFixed(0)} dB`;
    } else {
      this.readout.textContent = '';
    }
  }
}

function describe(a: VoiceAnalysis): string {
  if (!a.pitch) return 'Recording timeline';
  return `Recording timeline: ${a.duration.toFixed(1)} seconds, pitch from ${Math.round(a.pitch.minHz)} to ${Math.round(
    a.pitch.maxHz,
  )} hertz, ${a.pauses.length} pauses, ${a.syllables.length} syllables.`;
}
