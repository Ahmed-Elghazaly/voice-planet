import { NoVoiceError } from '../audio/analyze';
import type { Clip } from '../audio/clip';
import { growWorld, type World } from './pipeline';
import type { GrowRequest, GrowResponse } from './worker';

/**
 * Grows worlds in a Web Worker, or on the main thread where workers aren't
 * allowed (some sandboxed frames). Same code, same result either way.
 */
export class WorldGrower {
  private worker: Worker | null = null;
  private next = 1;
  private readonly pending = new Map<number, { resolve: (w: World) => void; reject: (e: Error) => void }>();

  constructor() {
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<GrowResponse>) => {
        this.settle(event.data);
      };
      this.worker.onerror = () => {
        this.fallBack();
      };
    } catch {
      this.worker = null;
    }
  }

  grow(clip: Clip, truncated: boolean): Promise<World> {
    if (!this.worker) return this.growHere(clip, truncated);
    const id = this.next++;
    const viaWorker = new Promise<World>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const copy: Clip = { sampleRate: clip.sampleRate, samples: clip.samples.slice() };
      const request: GrowRequest = { id, clip: copy, truncated };
      this.worker!.postMessage(request, [copy.samples.buffer]);
    });
    return viaWorker.catch((error: unknown) => {
      if (error instanceof Error && error.message === 'worker-failed') return this.growHere(clip, truncated);
      throw error;
    });
  }

  private growHere(clip: Clip, truncated: boolean): Promise<World> {
    return new Promise((resolve, reject) => {
      // Let the "growing…" state paint before the main thread gets busy.
      setTimeout(() => {
        try {
          resolve(growWorld(clip, { truncated }));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      }, 30);
    });
  }

  private settle(response: GrowResponse): void {
    const entry = this.pending.get(response.id);
    if (!entry) return;
    this.pending.delete(response.id);
    if (response.ok) entry.resolve(response.world);
    else if (response.name === 'NoVoiceError') {
      entry.reject(new NoVoiceError((response.reason as NoVoiceError['reason'] | undefined) ?? 'unvoiced'));
    } else {
      const error = new Error(response.message);
      error.name = response.name;
      entry.reject(error);
    }
  }

  /** The worker failed to start (e.g. blocked by the page's policy): carry on without it. */
  private fallBack(): void {
    this.worker?.terminate();
    this.worker = null;
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const w of waiting) w.reject(new Error('worker-failed'));
  }
}
