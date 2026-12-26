import type { Clip } from '../audio/clip';

/** Plays a clip and reports where it is, for the growth animation and the timeline. */
export class Player {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private duration = 0;
  private onEnd: (() => void) | null = null;

  get playing(): boolean {
    return this.source !== null;
  }

  /** Seconds into the clip, or null when not playing. */
  position(): number | null {
    if (!this.context || !this.source) return null;
    return Math.min(this.duration, this.context.currentTime - this.startedAt);
  }

  async play(clip: Clip, onEnd: () => void): Promise<boolean> {
    this.stop();
    try {
      this.context ??= new AudioContext();
      await this.context.resume();
    } catch {
      return false;
    }
    const ctx = this.context;
    const buffer = ctx.createBuffer(1, clip.samples.length, clip.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = clip.samples[i]! / 32767;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    this.duration = buffer.duration;
    this.onEnd = onEnd;
    source.onended = () => {
      if (this.source !== source) return;
      this.source = null;
      const done = this.onEnd;
      this.onEnd = null;
      done?.();
    };
    this.source = source;
    this.startedAt = ctx.currentTime + 0.05;
    source.start(this.startedAt);
    return true;
  }

  stop(): void {
    const s = this.source;
    this.source = null;
    this.onEnd = null;
    if (s) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
      s.disconnect();
    }
  }
}
