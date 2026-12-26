/// <reference lib="webworker" />
import type { Clip } from '../audio/clip';
import { growWorld } from './pipeline';

/**
 * Runs the whole analysis and planet generation off the main thread, so the
 * page stays responsive while a 20-second recording becomes a planet.
 */

export interface GrowRequest {
  readonly id: number;
  readonly clip: Clip;
  readonly truncated: boolean;
}

export type GrowResponse =
  | { readonly id: number; readonly ok: true; readonly world: ReturnType<typeof growWorld> }
  | {
      readonly id: number;
      readonly ok: false;
      readonly name: string;
      readonly message: string;
      readonly reason?: string;
    };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (event: MessageEvent<GrowRequest>) => {
  const { id, clip, truncated } = event.data;
  try {
    const world = growWorld(clip, { truncated });
    const m = world.mesh;
    scope.postMessage({ id, ok: true, world } satisfies GrowResponse, [
      m.positions.buffer,
      m.normals.buffer,
      m.colors.buffer,
      m.heights.buffer,
      m.birth.buffer,
      m.indices.buffer,
      m.trackLine.buffer,
    ]);
  } catch (error) {
    const e = error as Error & { reason?: string };
    scope.postMessage({ id, ok: false, name: e.name, message: e.message, reason: e.reason } satisfies GrowResponse);
  }
};
