import { clipFromChannels, type Clip } from '../audio/clip';

/**
 * Microphone capture of raw samples (no compression), with the browser's
 * echo cancellation, noise suppression and automatic gain turned off, so the
 * analysis hears the voice as it is.
 */

export const MAX_RECORD_SECONDS = 20;

export type RecorderError = 'insecure' | 'unsupported' | 'denied' | 'no-device' | 'busy' | 'blocked' | 'failed';

export class RecordingError extends Error {
  override name = 'RecordingError';
  constructor(readonly kind: RecorderError) {
    super(kind);
  }
}

export interface RecordingSession {
  /** Recent peak level 0..1 for the meter. */
  level(): number;
  /** Seconds recorded so far. */
  elapsed(): number;
  /** Stop and return the recording (null if nothing usable was captured). */
  stop(): Promise<{ clip: Clip; truncated: boolean } | null>;
  /** Stop and throw everything away. */
  cancel(): void;
}

export function classifyMediaError(error: unknown): RecorderError {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'no-device';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return 'failed';
  }
}

export async function startRecording(onAutoStop: () => void): Promise<RecordingSession> {
  if (!window.isSecureContext) throw new RecordingError('insecure');
  if (!('mediaDevices' in navigator) || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw new RecordingError('unsupported');
  }
  // Chromium exposes the frame's permissions policy; a frame without
  // allow="microphone" can't record however the user answers.
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature(f: string): boolean };
    featurePolicy?: { allowsFeature(f: string): boolean };
  };
  const policy = doc.permissionsPolicy ?? doc.featurePolicy;
  if (policy && !policy.allowsFeature('microphone')) throw new RecordingError('blocked');

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
  } catch (error) {
    throw new RecordingError(classifyMediaError(error));
  }

  const context = new AudioContext();
  await context.resume();
  const source = context.createMediaStreamSource(stream);
  const chunks: Float32Array[] = [];
  let count = 0;
  let peak = 0;
  const limit = Math.round(MAX_RECORD_SECONDS * context.sampleRate);
  let truncated = false;
  let stopped = false;
  let autoStopped = false;

  const take = (block: Float32Array): void => {
    if (stopped) return;
    let p = 0;
    for (let i = 0; i < block.length; i++) p = Math.max(p, Math.abs(block[i]!));
    peak = Math.max(p, peak * 0.85);
    const room = limit - count;
    if (block.length >= room) {
      chunks.push(block.slice(0, room));
      count = limit;
      truncated = true;
      if (!autoStopped) {
        autoStopped = true;
        onAutoStop();
      }
    } else {
      chunks.push(block);
      count += block.length;
    }
  };

  let node: AudioNode;
  try {
    await context.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url));
    const worklet = new AudioWorkletNode(context, 'worldsong-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
    worklet.port.onmessage = (e: MessageEvent<Float32Array>) => {
      take(e.data);
    };
    node = worklet;
  } catch {
    // Older browsers, or frames that block worklet modules: the deprecated
    // ScriptProcessorNode still works everywhere.
    /* eslint-disable @typescript-eslint/no-deprecated */
    const processor = context.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (e) => {
      take(new Float32Array(e.inputBuffer.getChannelData(0)));
    };
    /* eslint-enable @typescript-eslint/no-deprecated */
    processor.connect(context.destination);
    node = processor;
  }
  source.connect(node);

  const shutdown = (): void => {
    stopped = true;
    source.disconnect();
    node.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };

  return {
    level: () => peak,
    elapsed: () => count / context.sampleRate,
    async stop() {
      // Let the last block arrive from the audio thread.
      await new Promise((r) => setTimeout(r, 120));
      const rate = context.sampleRate;
      shutdown();
      if (count === 0) return null;
      const all = new Float32Array(count);
      let at = 0;
      for (const c of chunks) {
        all.set(c.subarray(0, Math.min(c.length, count - at)), at);
        at += c.length;
        if (at >= count) break;
      }
      return { clip: clipFromChannels([all], Math.round(rate)), truncated };
    },
    cancel: shutdown,
  };
}
