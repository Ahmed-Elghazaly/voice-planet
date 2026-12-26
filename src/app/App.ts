import { NoVoiceError } from '../audio/analyze';
import { clipFromChannels, MAX_SECONDS, type Clip } from '../audio/clip';
import { decodeWav, encodeWav, looksLikeWav } from '../audio/wav';
import { DEMO_SENTENCES, DEMO_VOICES, speak, type DemoVoice } from '../demo/voice';
import { toHex, labToLinear } from '../planet/color';
import { biomes } from '../planet/generate';
import { Stage, WebGLUnavailableError } from '../render/Stage';
import { FILE_ERROR, GROW_ERROR, NO_VOICE_MESSAGES, RECORDER_MESSAGES, WARNING_MESSAGES } from '../ui/content';
import { $, download, h, isTyping } from '../ui/dom';
import { fileName, groupCode } from '../ui/format';
import { Timeline } from '../ui/Timeline';
import { worldToJson } from '../export/data';
import type { World } from './pipeline';
import { Player } from './Player';
import { RecordingError, startRecording, type RecordingSession } from './Recorder';
import { WorldGrower } from './workerClient';

type State = 'loading' | 'idle' | 'recording' | 'growing' | 'playing';

interface Current {
  readonly world: World;
  readonly clip: Clip;
  readonly source: string;
}

/** Wires the page together: inputs → worker → stage, timeline and passport. */
export class App {
  private readonly root = $('#app');
  private readonly status = $('#status');
  private readonly grower = new WorldGrower();
  private readonly player = new Player();
  private readonly timeline = new Timeline($('#timeline') as HTMLCanvasElement, $('#timeline-readout'));
  private stage: Stage | null = null;
  private current: Current | null = null;
  private recording: RecordingSession | null = null;
  private voice: DemoVoice = DEMO_VOICES[0]!;
  private sentence = 0;
  private growSerial = 0;
  private animation = 0;

  constructor() {
    try {
      this.stage = new Stage($('#stage'));
    } catch (error) {
      if (!(error instanceof WebGLUnavailableError)) throw error;
      $('#no-webgl').hidden = false;
    }
    this.buildVoicePicker();
    this.bind();
    this.$text().value = DEMO_SENTENCES[0]!;
    this.keepFieldsOnReload();
    void this.firstWorld();
  }

  /**
   * Inside a Claude artifact, a new version reloads the page; hand the typed
   * sentence and the chosen voice to the host so they come back.
   */
  private keepFieldsOnReload(): void {
    type Saved = { text?: string; voice?: string };
    const hot = (
      window as Window & {
        claude?: { hot?: { snapshot(f: () => Saved): void; ready(f: (d: Saved) => void): void } };
      }
    ).claude?.hot;
    if (!hot) return;
    hot.ready((saved) => {
      if (typeof saved.text === 'string') this.$text().value = saved.text;
      const voice = DEMO_VOICES.find((v) => v.id === saved.voice);
      if (voice) {
        this.voice = voice;
        ($(`#voice-${voice.id}`) as HTMLInputElement).checked = true;
      }
    });
    hot.snapshot(() => ({ text: this.$text().value, voice: this.voice.id }));
  }

  private $text(): HTMLTextAreaElement {
    return $('#demo-text') as HTMLTextAreaElement;
  }

  private setState(state: State): void {
    this.root.dataset.state = state;
    const busy = state === 'recording' || state === 'growing' || state === 'loading';
    for (const id of ['#speak', '#file', '#shuffle']) ($(id) as HTMLButtonElement | HTMLInputElement).disabled = busy;
    ($('#record') as HTMLButtonElement).disabled = state === 'growing' || state === 'loading';
    ($('#replay') as HTMLButtonElement).disabled = busy || !this.current;
  }

  private say(text: string): void {
    this.status.textContent = text;
  }

  private toast(text: string, kind: 'info' | 'warn' | 'error' = 'info'): void {
    const el = h('p', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status', text });
    $('#toasts').append(el);
    setTimeout(
      () => {
        el.classList.add('toast-out');
      },
      kind === 'error' ? 9000 : 5000,
    );
    setTimeout(
      () => {
        el.remove();
      },
      kind === 'error' ? 9600 : 5600,
    );
  }

  private buildVoicePicker(): void {
    const box = $('#voice-options');
    for (const v of DEMO_VOICES) {
      const input = h('input', { type: 'radio', name: 'voice', id: `voice-${v.id}`, value: v.id });
      if (v === this.voice) input.checked = true;
      input.addEventListener('change', () => (this.voice = v));
      box.append(
        h(
          'label',
          { class: 'voice-option', for: `voice-${v.id}` },
          input,
          h('span', { class: 'voice-name', text: v.name }),
          h('span', { class: 'voice-desc', text: v.description }),
        ),
      );
    }
  }

  private bind(): void {
    $('#record').addEventListener('click', () => void (this.recording ? this.stopRecording() : this.startRecording()));
    $('#stop').addEventListener('click', () => void this.stopRecording());
    $('#cancel').addEventListener('click', () => {
      this.cancelRecording();
    });
    $('#demo-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.speakDemo();
    });
    $('#shuffle').addEventListener('click', () => {
      this.sentence = (this.sentence + 1) % DEMO_SENTENCES.length;
      this.$text().value = DEMO_SENTENCES[this.sentence]!;
    });
    $('#file').addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      const file = input.files?.[0];
      input.value = '';
      if (file) void this.openFile(file);
    });
    const stage = $('#stage');
    stage.addEventListener('dragover', (e) => {
      e.preventDefault();
      stage.classList.add('dropping');
    });
    stage.addEventListener('dragleave', () => {
      stage.classList.remove('dropping');
    });
    stage.addEventListener('drop', (e) => {
      e.preventDefault();
      stage.classList.remove('dropping');
      const file = e.dataTransfer?.files[0];
      if (file) void this.openFile(file);
    });
    $('#replay').addEventListener('click', () => void this.replay());
    $('#toggle-track').addEventListener('click', (e) => {
      const button = e.currentTarget as HTMLButtonElement;
      const on = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(on));
      if (this.stage) this.stage.showTrack = on;
    });
    $('#save-png').addEventListener('click', () => void this.savePicture());
    $('#save-glb').addEventListener('click', () => void this.saveModel());
    $('#save-wav').addEventListener('click', () => void this.saveRecording());
    $('#save-json').addEventListener('click', () => void this.saveData());
    if (__PREVIEW__) {
      // The preview's host only takes common file types: no GLB or WAV there.
      $('#save-glb').hidden = true;
      $('#save-wav').hidden = true;
    }
    const help = $('#help') as HTMLDialogElement;
    $('#help-open').addEventListener('click', () => {
      help.showModal();
    });
    help.addEventListener('click', (e) => {
      if (e.target === help) help.close();
    });
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || help.open) return;
      const key = e.key.toLowerCase();
      if (key === 'r') void (this.recording ? this.stopRecording() : this.startRecording());
      else if (key === 'p') void this.replay();
      else if (key === 't') {
        e.preventDefault();
        this.$text().focus();
      } else if (key === 's') void this.savePicture();
      else if (key === '?') help.showModal();
      else if (key === 'escape' && this.recording) this.cancelRecording();
    });
  }

  /** The start screen: a planet grown from the first demo sentence, shown fully grown. */
  private async firstWorld(): Promise<void> {
    this.setState('loading');
    const rendered = speak(DEMO_SENTENCES[0]!, this.voice);
    const ok = await this.grow(rendered.clip, false, `${this.voice.name}, a demo voice`, false);
    if (ok) this.say('This world grew from a demo voice. Record your own, or type a sentence.');
  }

  private async speakDemo(): Promise<void> {
    const text = this.$text().value.trim();
    if (!/[a-z]/i.test(text)) {
      this.toast('Type a sentence with some words in it first.', 'warn');
      this.$text().focus();
      return;
    }
    const rendered = speak(text, this.voice);
    await this.grow(
      rendered.clip,
      false,
      `${this.voice.name} saying “${text.length > 60 ? text.slice(0, 57) + '…' : text}”`,
      true,
    );
  }

  private async startRecording(): Promise<void> {
    if (this.recording || this.root.dataset.state === 'growing') return;
    this.player.stop();
    try {
      this.recording = await startRecording(() => void this.stopRecording());
    } catch (error) {
      const kind = error instanceof RecordingError ? error.kind : 'failed';
      this.toast(RECORDER_MESSAGES[kind], 'error');
      this.say(RECORDER_MESSAGES[kind]);
      return;
    }
    this.setState('recording');
    $('#recording').hidden = false;
    $('#record').setAttribute('aria-pressed', 'true');
    $('.record-label').textContent = 'Stop and grow';
    this.say('Recording. Say a sentence, then press Stop.');
    ($('#stop') as HTMLButtonElement).focus();
    const ring = $('#recording-ring');
    const time = $('#recording-time');
    const tick = (): void => {
      if (!this.recording) return;
      ring.style.setProperty('--level', String(Math.min(1, this.recording.level() * 2.5)));
      time.textContent = this.recording.elapsed().toFixed(1);
      this.animation = requestAnimationFrame(tick);
    };
    tick();
  }

  private endRecordingUi(): void {
    cancelAnimationFrame(this.animation);
    $('#recording').hidden = true;
    $('#record').setAttribute('aria-pressed', 'false');
    $('.record-label').textContent = 'Record your voice';
  }

  private async stopRecording(): Promise<void> {
    const session = this.recording;
    if (!session) return;
    this.recording = null;
    this.endRecordingUi();
    const result = await session.stop();
    if (!result) {
      this.setState('idle');
      this.toast(NO_VOICE_MESSAGES.silent, 'error');
      return;
    }
    await this.grow(result.clip, result.truncated, 'Your voice', true);
  }

  private cancelRecording(): void {
    this.recording?.cancel();
    this.recording = null;
    this.endRecordingUi();
    this.setState('idle');
    this.say('Recording cancelled.');
  }

  private async openFile(file: File): Promise<void> {
    if (this.root.dataset.state === 'growing' || this.recording) return;
    let clip: Clip;
    let truncated: boolean;
    try {
      const bytes = await file.arrayBuffer();
      if (looksLikeWav(bytes)) {
        clip = decodeWav(bytes);
        truncated = clip.samples.length >= MAX_SECONDS * clip.sampleRate;
      } else {
        // Other formats: the browser decodes them, at the file's own rate where it can.
        const context = new OfflineAudioContext(1, 1, 48000);
        const buffer = await context.decodeAudioData(bytes);
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
        truncated = buffer.duration > MAX_SECONDS;
        clip = clipFromChannels(channels, buffer.sampleRate);
      }
    } catch {
      this.toast(FILE_ERROR, 'error');
      return;
    }
    await this.grow(clip, truncated, file.name, true);
  }

  /** Analyse a clip, show its planet, and (optionally) play it back while the planet grows. */
  private async grow(clip: Clip, truncated: boolean, source: string, animate: boolean): Promise<boolean> {
    const serial = ++this.growSerial;
    this.player.stop();
    this.setState('growing');
    this.say('Listening to the recording and growing its world…');
    let world: World;
    try {
      world = await this.grower.grow(clip, truncated);
    } catch (error) {
      if (serial !== this.growSerial) return false;
      this.setState('idle');
      const message = error instanceof NoVoiceError ? NO_VOICE_MESSAGES[error.reason] : GROW_ERROR;
      this.toast(message, 'error');
      this.say(message);
      return false;
    }
    if (serial !== this.growSerial) return false;
    this.current = { world, clip, source };
    this.showPassport(world, source);
    for (const w of world.analysis.warnings) this.toast(WARNING_MESSAGES[w], 'warn');
    const colours = biomes(world.traits);
    this.timeline.set(world.analysis, {
      pitch: toHex(labToLinear([0.85, 0.12, 0.13])),
      water: toHex(labToLinear(colours.shallow)),
      land: toHex(labToLinear(colours.lush)),
    });
    this.stage?.show(world.mesh, world.traits);
    this.setState('idle');
    if (animate) await this.replay();
    else {
      this.stage?.setProgress(1.1);
      this.timeline.setPlayhead(null);
    }
    return true;
  }

  private showPassport(world: World, source: string): void {
    const { traits, mesh, analysis } = world;
    $('#passport').hidden = false;
    $('#planet-name').textContent = traits.name;
    $('#planet-source').textContent = `Grown from ${source} · ${analysis.duration.toFixed(1)} s`;
    const facts = $('#facts');
    facts.replaceChildren();
    for (const f of traits.facts) {
      facts.append(
        h(
          'div',
          { class: 'fact', 'data-fact': f.id },
          h('dt', { text: f.label }),
          h(
            'dd',
            {},
            h('span', { class: 'fact-value', text: f.value }),
            h('span', { class: 'fact-because', text: f.because }),
          ),
        ),
      );
    }
    $('#recording-code').textContent = groupCode(analysis.fingerprint);
    $('#planet-code').textContent = groupCode(mesh.code);
  }

  private async replay(): Promise<void> {
    const current = this.current;
    if (!current || !this.stage || this.recording || this.root.dataset.state === 'growing') return;
    const stage = this.stage;
    const { analysis } = current.world;
    this.setState('playing');
    this.say(`Growing ${current.world.traits.name}…`);
    stage.setProgress(0);
    stage.follow(true);
    const span = Math.max(0.2, analysis.speechEnd - analysis.speechStart);
    const toProgress = (t: number): number => (t - analysis.speechStart) / span;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(this.animation);
      stage.follow(false);
      // Let the last growth and the rings finish over a moment.
      const from = Math.max(1, stage.getProgress());
      const started = performance.now();
      const settle = (): void => {
        const p = from + (performance.now() - started) / 1500;
        stage.setProgress(Math.min(1.12, p));
        if (p < 1.12 && this.current === current) this.animation = requestAnimationFrame(settle);
      };
      settle();
      this.timeline.setPlayhead(null);
      this.setState('idle');
      this.say(`${current.world.traits.name} is grown. Drag to explore it.`);
    };
    const playing = await this.player.play(current.clip, finish);
    if (reduced || !playing) {
      stage.setProgress(1.12);
      if (!playing) finish();
      return;
    }
    const tick = (): void => {
      const t = this.player.position();
      if (t === null || this.current !== current) return;
      stage.setProgress(Math.max(0, toProgress(t)));
      this.timeline.setPlayhead(Math.max(0, t));
      this.animation = requestAnimationFrame(tick);
    };
    tick();
  }

  /** Offer a file; report the outcome in a toast. */
  private async offer(blob: Blob, name: string, done: string): Promise<void> {
    try {
      if (await download(blob, name)) this.toast(done);
    } catch {
      this.toast('That file can’t be saved from this page.', 'warn');
    }
  }

  private async savePicture(): Promise<void> {
    if (!this.current || !this.stage) return;
    const blob = await this.stage.snapshot();
    const { traits, analysis } = this.current.world;
    await this.offer(blob, fileName(traits.name, analysis.fingerprint, 'png'), 'Saved a picture of the view.');
  }

  private async saveModel(): Promise<void> {
    if (!this.current || !this.stage) return;
    const { mesh, traits, analysis } = this.current.world;
    const glb = await this.stage.exportGlb(mesh, traits);
    await this.offer(
      new Blob([glb], { type: 'model/gltf-binary' }),
      fileName(traits.name, analysis.fingerprint, 'glb'),
      'Saved the planet as a 3D model (GLB).',
    );
  }

  private async saveRecording(): Promise<void> {
    if (!this.current) return;
    const { clip, world } = this.current;
    await this.offer(
      new Blob([encodeWav(clip)], { type: 'audio/wav' }),
      fileName(world.traits.name, world.analysis.fingerprint, 'wav'),
      'Saved the recording. Open it here again to regrow this exact planet.',
    );
  }

  private async saveData(): Promise<void> {
    if (!this.current) return;
    const { world, source } = this.current;
    await this.offer(
      new Blob([worldToJson(world, source)], { type: 'application/json' }),
      fileName(world.traits.name, world.analysis.fingerprint, 'json'),
      'Saved the analysis as JSON.',
    );
  }
}
