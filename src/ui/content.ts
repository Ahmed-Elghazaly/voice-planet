import type { AnalysisWarning, NoVoiceError } from '../audio/analyze';
import type { RecorderError } from '../app/Recorder';

/** All user-facing wording that isn't in index.html, in one place. */

export const RECORDER_MESSAGES: Record<RecorderError, string> = {
  insecure:
    'Browsers only allow the microphone on secure (https) pages. Open Worldsong over https, or try a demo voice.',
  unsupported: 'This browser cannot record audio. Try a demo voice, or open a recording you already have.',
  denied:
    'Microphone access was turned down. Allow it in the site settings (the icon by the address bar), or try a demo voice.',
  'no-device': 'No microphone was found. Plug one in, or try a demo voice or a recording.',
  busy: 'The microphone is in use by another app, or could not start. Close the other app and try again.',
  blocked:
    'This page is shown inside a frame that doesn’t allow the microphone. Try a demo voice or open a recording, or open Worldsong in its own tab.',
  failed: 'The microphone could not start. Try again, or try a demo voice.',
};

export const NO_VOICE_MESSAGES: Record<NoVoiceError['reason'], string> = {
  silent: 'That recording is silent, or too quiet to hear a voice. Try again a little closer to the microphone.',
  unvoiced:
    'No voice could be found in that recording, only noise or whispering. Try speaking or singing a full sentence.',
  short: 'There’s too little speech in that recording. Say a whole sentence, a few seconds long.',
};

export const WARNING_MESSAGES: Record<AnalysisWarning, string> = {
  clipped:
    'Parts of the recording were too loud and distorted, which can upset the pitch. Try again a little further from the microphone.',
  quiet: 'The recording is very quiet; the analysis works best a little closer to the microphone.',
  noisy: 'There’s a lot of background noise, so some pauses may have been missed.',
  truncated: 'Only the first part of the recording was used.',
};

export const FILE_ERROR =
  'That file couldn’t be read as audio. WAV files always work; other formats depend on your browser.';
export const GROW_ERROR = 'Something went wrong while growing the planet. Please try again.';
