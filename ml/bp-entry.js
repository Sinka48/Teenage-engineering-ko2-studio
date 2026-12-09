// Bundled separately (tfjs is big): loaded only when someone sings into the app.
import * as tf from '@tensorflow/tfjs';
import { BasicPitch } from '@spotify/basic-pitch/esm/inference.js';
import { addPitchBendsToNoteEvents, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch/esm/toMidi.js';

let bp = null;
/** audio: AudioBuffer, mono, 22050 Hz. Returns notes in seconds. */
export async function transcribe(audio, modelUrl, opts = {}) {
  if (!bp) bp = new BasicPitch(tf.loadGraphModel(modelUrl));
  const frames = [], onsets = [], contours = [];
  await bp.evaluateModel(audio, (f, o, c) => { frames.push(...f); onsets.push(...o); contours.push(...c); }, () => {});
  // monophonic voice: melodia trick on, a bit stricter onsets
  const ev = outputToNotesPoly(frames, onsets, opts.onset ?? 0.4, opts.frame ?? 0.3, opts.minLen ?? 5, true, null, null, true);
  return noteFramesToTime(addPitchBendsToNoteEvents(contours, ev)).map((n) => ({ start: n.startTimeSeconds, dur: n.durationSeconds, midi: n.pitchMidi, amp: n.amplitude }));
}
