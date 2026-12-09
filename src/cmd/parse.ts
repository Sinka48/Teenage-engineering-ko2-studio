// Offline command understanding: plain phrases → actions. No internet needed.
import { FADER_PARAMS, FX_TYPES } from '../format/project';
import { GENRES } from '../gen/generate';

export interface Call { name: string; args: Record<string, unknown> }

const GENRE_WORDS: [RegExp, string][] = [
  [/deep\s*house/, 'deephouse'], [/\bhouse\b/, 'house'], [/techno/, 'techno'], [/minimal/, 'minimal'], [/electro\b/, 'electro'],
  [/garage|2.?step|ukg/, 'ukg'], [/\btrap\b/, 'trap'], [/boom\s*bap|hip.?hop|hiphop|\brap\b/, 'boombap'], [/drill/, 'drill'], [/phonk/, 'phonk'],
  [/d(rum)?\s*(&|and|n)\s*b(ass)?|\bdnb\b/, 'dnb'], [/jungle/, 'jungle'], [/dubstep|half.?time/, 'dubstep'], [/break.?beat|breaks\b/, 'breaks'],
  [/afro/, 'afro'], [/amapiano|piano\s*house/, 'amapiano'], [/lo.?fi/, 'lofi'], [/reggaeton|dembow|perreo/, 'dembow'], [/jersey/, 'jersey'],
  [/disco|funk/, 'disco'], [/footwork|juke/, 'footwork'], [/ambient|downtempo|chill/, 'ambient'],
];
const NOTES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const FLATS: Record<string, string> = { db: 'c#', eb: 'd#', gb: 'f#', ab: 'g#', bb: 'a#' };
const TARGET_WORDS = 'open hats?|hi-?hats?|hats?|kicks?|snares?|claps?|rims?|toms?|perc(?:ussion)?|cowbells?|shakers?|bass|808|subs?|chords?|keys|leads?|melody|synths?';

function genreOf(t: string) { for (const [re, id] of GENRE_WORDS) if (re.test(t)) return id; return undefined; }
function groupOf(t: string) {
  const m = t.match(/\bgroup\s*([abcd])\b/) ?? t.match(/\b(?:on|in|to|for)\s+([abcd])\b(?!\s*(?:#|sharp|flat|b\b|minor|major|min\b|maj\b|dorian|phrygian|lydian|mixolydian|locrian|pentatonic|m\b))/) ?? t.match(/\b([abcd])\s+group\b/);
  return m?.[1];
}
function padsOf(t: string): string[] | undefined {
  const out: string[] = [];
  for (const m of t.matchAll(/\bpads?\s*((?:[0-9.e](?:\s*(?:,|and|&)\s*|\s+)?)+)/g)) for (const x of m[1].split(/[\s,&]+|and/)) if (/^[0-9.e]$/.test(x)) out.push(x === 'e' ? 'E' : x);
  for (const m of t.matchAll(new RegExp(`\\b(${TARGET_WORDS})\\b`, 'g'))) {
    let w = m[1];
    if (/^open hats?$/.test(w)) w = 'open hat';
    else w = w.replace(/^hi-?hats?$/, 'hats').replace(/s$/, (s) => (w === 'bass' ? s : ''));
    if (!out.includes(w)) out.push(w);
  }
  return out.length ? out : undefined;
}
/** "for pling chord", "on pad 7", "for the selected pad": generate for one pad only. */
function onePad(t: string): string | string[] | undefined {
  if (/\b(selected|this|current) (pad|sound)\b/.test(t)) return 'selected';
  const nums = t.match(/\bpads?\s*((?:[0-9.e](?:\s*(?:,|and|&)\s*|\s+)?)+)/)?.[1]?.split(/[\s,&]+|and/).filter((x) => /^[0-9.e]$/.test(x)).map((x) => (x === 'e' ? 'E' : x));
  if (nums?.length === 1) return nums[0];
  if (nums && nums.length > 1) return nums;
  const m = t.match(/\bfor (?:the |my )?(?:pad |sound )?(.+?)(?=\s+(?:in|on|at|with)\s|,|$)/);
  const w = m?.[1]?.trim();
  if (!w || /^(group|it|this|that|me|a |an )/.test(w) || /^(drums?|perc(ussion)?|bass(line)?|chords?|melody|lead|arp|keys)$/.test(w)) return undefined;
  return w.replace(/\s+(pattern|beat|loop|part)$/, '') || undefined;
}
const pct = (s?: string) => (s == null ? undefined : Number(s) > 1 ? Number(s) / 100 : Number(s));
function partOf(t: string) {
  if (/\bdrums?\b|\bbeat\b|\bgroove\b|\brhythm\b/.test(t)) return 'drums';
  if (/\bperc(ussion)?\b/.test(t)) return 'perc';
  if (/\bbass(line)?\b|\b808\b|\bsub\b/.test(t)) return 'bass';
  if (/\bchords?\b|\bkeys\b|\bstabs?\b/.test(t)) return 'chords';
  if (/\barp(eggio|eggiator)?s?\b/.test(t)) return 'arp';
  if (/\bmelody\b|\blead\b|\briff\b|\bhook\b/.test(t)) return 'melody';
  return undefined;
}
function keyOf(t: string) {
  const m = t.match(/\bin\s+([a-g](?:#|b)?)\s*(major|minor|maj|min|m\b|dorian|phrygian|lydian|mixolydian)?/);
  if (!m) return {};
  const n = FLATS[m[1]] ?? m[1];
  const root = NOTES.indexOf(n);
  const sc = m[2] ? ({ maj: 'major', major: 'major', min: 'minor', minor: 'minor', m: 'minor' } as Record<string, string>)[m[2]] ?? m[2] : undefined;
  return root >= 0 ? { root, ...(sc ? { scale: sc } : {}) } : {};
}

/** One clause → zero or more calls. */
function clause(t: string): Call[] {
  const g = groupOf(t);
  const base: Record<string, unknown> = g ? { group: g } : {};
  const pads = padsOf(t);
  const n = (re: RegExp) => { const m = t.match(re); return m ? Number(m[1]) : undefined; };

  // transport
  if (/^(play|start)( it| the beat| playback)?$/.test(t)) return [{ name: 'transport', args: { op: 'play' } }];
  if (/^(stop|pause)( it| playback)?$/.test(t)) return [{ name: 'transport', args: { op: 'stop' } }];

  // reference track dropped into ask: "make something like this", "drums like the reference"
  if (/\b(like|from|use|match)\s+(the|this|my|that)?\s*(reference|ref|track|song|tune|file)\b|\blike this\b|\buse (the|my) reference\b/.test(t)) {
    const pt = partOf(t);
    return [{ name: 'use_reference', args: { ...base, ...(pt ? { parts: [pt] } : {}) } }];
  }

  // tempo
  const bpm = n(/(\d{2,3})\s*bpm/) ?? n(/(?:tempo|bpm)\s*(?:to|=|at)?\s*(\d{2,3})/);
  if (bpm) return [{ name: 'set_tempo', args: { bpm } }];
  if (/\b(faster|speed up)\b/.test(t) && !pads) return [{ name: 'set_tempo', args: { change: n(/by\s*(\d+)/) ?? 5 } }];
  if (/\b(slower|slow down)\b/.test(t) && !pads) return [{ name: 'set_tempo', args: { change: -(n(/by\s*(\d+)/) ?? 5) } }];

  // scenes / song
  // variations of the current pattern on the next free pattern: "make a b part", "add a drum fill variation"
  if (/\bb[- ]?(part|section|variation)\b|\bvariation\b/.test(t) && !/\bfill\b/.test(t)) return [{ name: 'make_variation', args: { ...base, kind: 'b' } }];
  if (/\b(drum )?fill\b/.test(t) && /\b(variation|version|pattern|make|add)\b/.test(t) && !/\b(empty|pads?|sounds?|kit|it up)\b/.test(t)) return [{ name: 'make_variation', args: { ...base, kind: 'fill' } }];
  if (/\b(new|empty|add)\s+scene\b/.test(t) && !genreOf(t)) return [{ name: 'scenes', args: { op: 'new' } }];
  if (/\b(duplicate|copy)\s+(the\s+)?scene\b/.test(t)) return [{ name: 'scenes', args: { op: 'duplicate' } }];
  const songM = t.match(/\bsong\b[^0-9]*((?:\d+[\s,>→-]*)+)/);
  if (songM) return [{ name: 'scenes', args: { op: 'set_song', order: songM[1].match(/\d+/g)!.map(Number) } }];
  const selScene = n(/\b(?:go to|select|open|show)\s+scene\s*(\d+)/);
  if (selScene) return [{ name: 'scenes', args: { op: 'select', value: selScene } }];

  // master FX
  const fx = FX_TYPES.find((f, i) => i > 0 && new RegExp(`\\b${f}\\b`).test(t)) ?? (/\bverb\b|\bspace\b/.test(t) ? 'reverb' : /\becho\b/.test(t) ? 'delay' : /\b(dirt|distort|crunch|saturat)/.test(t) ? 'distortion' : undefined);
  if (/\b(no|remove|turn off|disable)\s+(the\s+)?(fx|effects?)\b|\bfx off\b/.test(t)) return [{ name: 'set_fx', args: { type: 'off' } }];
  if (fx && !/\bfader|sweep\b/.test(t) && (fx !== 'filter' || /\b(fx|effect)\b/.test(t))) {
    const amt = pct(t.match(/(\d+)\s*%/)?.[1]) ?? (/\b(lots|heavy|big|huge|max)\b/.test(t) ? 0.8 : /\b(little|subtle|light|bit)\b/.test(t) ? 0.25 : undefined);
    return [{ name: 'set_fx', args: { type: fx, ...(amt != null ? { x: amt, y: amt } : {}) } }];
  }

  // fader sweeps
  const fp = FADER_PARAMS.find((p) => new RegExp(`\\b${p.toLowerCase()}\\b`).test(t)) ?? (/\bfilter\b|\bcutoff\b|\blow.?pass\b/.test(t) ? 'LPF' : /\bhigh.?pass\b/.test(t) ? 'HPF' : /\bvolume|level\b/.test(t) && /sweep|fade|rise/.test(t) ? 'LVL' : undefined);
  if (fp && /\b(sweep|automat|rise|fade|open|close|ramp|build)/.test(t)) {
    const down = /\b(down|close|fade out|closing)\b/.test(t);
    return [{ name: 'fader_sweep', args: { ...base, param: fp, from: down ? 1 : 0.1, to: down ? 0.1 : 1, ...(n(/over\s*(\d+)\s*bars?/) ? { bars: n(/over\s*(\d+)\s*bars?/) } : {}) } }];
  }

  // mute / solo pads while listening
  {
    const m = t.match(/^(un)?(mute|solo)\b/) ?? t.match(/\b(un)?(mute|solo)\b/);
    if (m && !/\bgroups?\s*$/.test(t)) {
      if (/\b(all|everything)\b/.test(t) && m[1]) return [{ name: 'listen', args: { op: 'clear' } }];
      return [{ name: 'listen', args: { ...base, ...(pads ? { pads } : {}), op: `${m[1] ? 'un' : ''}${m[2]}` } }];
    }
    if (/\b(hear|play) (all|everything)\b|\bclear (mutes?|solos?)\b/.test(t)) return [{ name: 'listen', args: { op: 'clear' } }];
  }
  // load sounds: "load a trap kit on group a", "fill the empty pads", "load a bass sound"
  if (/\b(load|fill|add|give me)\b/.test(t) && /\b(kit|sounds?|samples?|empty pads?)\b/.test(t) && !/\b(with|swap|replace)\b/.test(t)) {
    const pt = /\bkit\b/.test(t) && !partOf(t) ? 'drums' : partOf(t);
    const genre = genreOf(t);
    return [{ name: 'load_sounds', args: { ...base, ...(pt ? { parts: [pt === 'arp' ? 'melody' : pt] } : {}), ...(genre ? { genre } : {}) } }];
  }

  // swap sample: "change sample pack", "different sound for piano", "another kick", "swap the snare with 909"
  {
    const notSound = /\b(velocit|pitch|tune|length|notes?|pattern|scene|groove|beat|fx|effect|reverb|delay|tempo|bpm|bars?|swing|shuffle|volume|level|pan)/.test(t);
    const soundWord = /\b(sample|sound|kit|pack)s?\b/.test(t);
    const otherWord = /\b(different|another|other|swap|replace|change|new)\b/.test(t);
    if (!notSound && otherWord && (soundWord || /\b(different|another|other|swap|replace)\b/.test(t))) {
      const to = t.match(/\b(?:to|with|into)\s+(?:an?\s+|the\s+|some\s+)?(.+?)(?:\s+(?:on|in)\s+group\s+[abcd])?$/)?.[1]?.replace(/\b(ones?|samples?|sounds?|pack|kit)\b/g, '').trim();
      const query = to && !/^group\s*[abcd]$/.test(to) ? to : 'similar';
      const pack = /\b(sample ?pack|kit|all (the )?(sounds|samples)|(sounds|samples) (on|in|for) group|every (sound|sample|pad)|whole group)\b/.test(t) || /\b(sounds|samples)\b/.test(t) && !/\bfor\b(?!\s+group)/.test(t);
      if (pack) return [{ name: 'swap_sample', args: { ...base, pads: 'all', query } }];
      const nm = t.match(/\bfor (?:the |my )?(.+?)(?=\s+(?:to|with|into|on|in)\s|$)/)?.[1]
        ?? t.match(/\b(?:different|another|other|new)\s+(?!sound|sample)(.+?)(?:\s+(?:sound|sample)s?)?(?=\s+(?:to|with|into|on|in)\s|$)/)?.[1]
        ?? t.match(/\b(?:swap|replace|change)\s+(?:out\s+)?(?:the |my )?(?:sample |sound )?(?:of |on |for )?(?:the )?(.+?)(?:\s+(?:sound|sample)s?)?(?=\s+(?:to|with|into|on|in)\s|$)/)?.[1];
      const target = pads ?? (nm && !/^(sound|sample|it|this|one)$/.test(nm.trim()) ? [nm.replace(/\b(sound|sample)s?\b/g, '').trim()] : undefined);
      const tg = target ?? (/\b(this|selected|current)\b/.test(t) ? ['selected'] : undefined);
      if (tg) return [{ name: 'swap_sample', args: { ...base, pads: tg, query } }];
    }
  }
  const sw = t.match(/\b(?:swap|change|replace|load|put)\b.*?\b(?:sample|sound)\b.*?\b(?:to|with|for)\s+(.+)$/) ?? t.match(/\b(next|previous)\s+(?:sample|sound)\b/);
  if (sw && pads) return [{ name: 'swap_sample', args: { ...base, pads, query: sw[1].replace(/\b(sample|sound|one)\b/g, '').trim() || 'next' } }];

  // note edits
  if (/\bvelocit|\bdynamics\b|\bloud|\bsoft|\bquiet|\baccent/.test(t)) {
    if (/random|vary|varied|humanize/.test(t)) { const r = t.match(/(\d+)\s*(?:-|to)\s*(\d+)/); return [{ name: 'edit_notes', args: { ...base, pads, op: 'random_velocity', ...(r ? { min: Number(r[1]), max: Number(r[2]) } : {}) } }]; }
    if (/accent/.test(t)) return [{ name: 'edit_notes', args: { ...base, pads, op: 'accent' } }];
    const v = n(/(?:velocity|to|=)\s*(\d{1,3})\b/);
    if (v != null) return [{ name: 'edit_notes', args: { ...base, pads, op: 'set_velocity', value: v } }];
    if (/\b(louder|harder|up)\b/.test(t)) return [{ name: 'edit_notes', args: { ...base, pads, op: 'scale_velocity', amount: 1.25 } }];
    if (/\b(softer|quieter|lower|down)\b/.test(t)) return [{ name: 'edit_notes', args: { ...base, pads, op: 'scale_velocity', amount: 0.75 } }];
  }
  if (/\bhumani[sz]e|\bloose|\bsloppy|\bhuman\b/.test(t)) return [{ name: 'edit_notes', args: { ...base, pads, op: 'humanize', amount: pct(t.match(/(\d+)\s*%/)?.[1]) ?? 0.4 } }];
  if (/\b(late|early|nudge|shift|delay)\b/.test(t) && pads) {
    const amt = n(/(\d+(?:\.\d+)?)\s*(?:steps?|16ths?)/) ?? (/\bslightly|bit|little\b/.test(t) ? 0.2 : 0.5);
    return [{ name: 'edit_notes', args: { ...base, pads, op: 'shift', amount: /\bearly\b|\bback\b/.test(t) ? -amt : amt } }];
  }
  if (/\btranspose|\boctave|semitone/.test(t) && !/\bgenerat|\bmake|\bcreate/.test(t) && !partOf(t)) {
    const st = n(/(-?\d+)\s*semitone/) ?? (/octave/.test(t) ? 12 : 0);
    return [{ name: 'edit_notes', args: { ...base, pads, op: 'transpose', amount: /\bdown\b/.test(t) ? -Math.abs(st) : st } }];
  }
  if (/\b(delete|remove|clear|mute out|kill)\b/.test(t) && pads) return [{ name: 'edit_notes', args: { ...base, pads, op: 'delete' } }];
  if (/\b(clear|empty|wipe)\b.*\b(pattern|group|everything|all)\b/.test(t)) return [{ name: 'pattern', args: { ...base, op: 'clear' } }];
  if (/\b(thin|sparser|less|fewer|simpler|strip)\b/.test(t)) return [{ name: 'edit_notes', args: { ...base, pads, op: 'thin', amount: pct(t.match(/(\d+)\s*%/)?.[1]) ?? 0.35 } }];
  if (/\b(busier|more notes|denser|fill (it )?up|add more)\b/.test(t)) return [{ name: 'edit_notes', args: { ...base, pads, op: 'fill', amount: pct(t.match(/(\d+)\s*%/)?.[1]) ?? 0.25 } }];
  if (/\breverse\b|\bbackwards\b/.test(t)) return [{ name: 'edit_notes', args: { ...base, pads, op: 'reverse' } }];
  const len = n(/\b(?:length|notes?)\s*(?:to\s*)?(\d+(?:\.\d+)?)\s*steps?/);
  if (len) return [{ name: 'edit_notes', args: { ...base, pads, op: 'set_length', value: len } }];

  // pad / sound edit
  if (pads && /\b(pitch|tune|level|volume|gain|pan|attack|release|one.?shot|legato|key mode|choke)\b/.test(t)) {
    const a: Record<string, unknown> = { ...base, pads };
    const val = (w: string) => { const m = t.match(new RegExp(`${w}[^0-9-]*(-?\\d+)`)); return m ? Number(m[1]) : undefined; };
    const rel = /\b(by|up|down|more|less|\+)\b/.test(t);
    const sign = /\bdown\b|\bless\b|\blower\b/.test(t) ? -1 : 1;
    if (/pitch|tune/.test(t)) a.pitch = (val('(?:pitch|tune)') ?? 1) * (rel ? sign : 1);
    if (/level|volume|gain/.test(t)) a.level = val('(?:level|volume|gain)') ?? (/\bdown|quieter|less\b/.test(t) ? -20 : 20);
    if (/\bpan\b/.test(t)) a.pan = /left/.test(t) ? -(val('pan') ?? 8) : /right/.test(t) ? (val('pan') ?? 8) : /center|centre|middle/.test(t) ? 0 : val('pan');
    if (/attack/.test(t)) a.attack = val('attack');
    if (/release/.test(t)) a.release = /\bfull\b/.test(t) ? 255 : val('release');
    if (/one.?shot/.test(t)) a.mode = 'one'; else if (/legato/.test(t)) a.mode = 'legato'; else if (/key mode/.test(t)) a.mode = 'key';
    if (/choke/.test(t)) a.choke = !/\b(no|off|without)\b/.test(t);
    if (rel || (/level|volume|gain/.test(t) && val('(?:level|volume|gain)') == null)) a.relative = true;
    return [{ name: 'set_pad', args: a }];
  }

  // pattern length
  const bars = n(/(\d+)\s*bars?/);
  const gen = genreOf(t) || partOf(t) || /\bgenerat/.test(t) || (/\b(make|create|give|build|write|compose|new)\b/.test(t) && (partOf(t) || /\b(beat|pattern|scene|track|song|loop|section|intro|drop|break)\b/.test(t)));
  if (bars && !gen) return [{ name: 'pattern', args: { ...base, op: 'set_bars', value: bars } }];

  // generation
  if (/\bmutate|\bvariation of|\bvary it|\bchange it a bit\b/.test(t)) return [{ name: 'generate_pattern', args: { ...base, genre: genreOf(t), mutate: pct(t.match(/(\d+)\s*%/)?.[1]) ?? 0.35, part: partOf(t) ?? 'auto' } }];
  if (gen || /\bsurprise\b|\brandom (beat|pattern)\b/.test(t)) {
    const genre = genreOf(t) ?? (/\bsurprise|random\b/.test(t) ? GENRES[Math.floor(Math.random() * GENRES.length)].id : undefined);
    const k = keyOf(t);
    const common: Record<string, unknown> = { ...(genre ? { genre } : {}), ...(bars ? { bars } : {}), ...k };
    if (/\bdark\b/.test(t)) common.progression = 1; else if (/\bepic\b/.test(t)) common.progression = 2; else if (/\bsad\b/.test(t)) common.progression = 3; else if (/\bhappy|uplift|bright\b/.test(t)) common.progression = 4; else if (/\bjazz/.test(t)) common.progression = 6;
    if (/\bbusy|dense|crazy|wild\b/.test(t)) common.density = 0.85; else if (/\bsparse|simple|minimal\b/.test(t)) common.density = 0.25;
    if (/\bswing|shuffle|bouncy\b/.test(t)) common.shuffle = 0.45;
    if (/\brolls?\b|\bratchet/.test(t)) common.rolls = 0.7;
    if (/\bacid\b/.test(t)) common.bass_style = 'acid'; else if (/\bwalking\b/.test(t)) common.bass_style = 'walking'; else if (/\b808\b|\bsub\b/.test(t)) common.bass_style = 'sub';
    for (const [re, id] of [[/\bup.?down\b/, 'updown'], [/\bdown(ward)?\b/, 'down'], [/\brandom\b/, 'random'], [/\bbroken\b/, 'broken'], [/\bpump|octave\b/, 'pump'], [/\btrance\b/, 'trance'], [/\bpluck/, 'pluck'], [/\bpinky|pedal\b/, 'pinky'], [/\bcascad|triplet/, 'cascade']] as [RegExp, string][]) if (re.test(t)) { common.arp_preset = id; break; }
    const rate = t.match(/\b1\/(8|16t?|32)\b/)?.[0]; if (rate) common.arp_rate = rate.replace('t', 'T');
    const sec = t.match(/\b(intro|break|drop|groove|verse|chorus|outro)\b/)?.[1];
    if (/\bscene\b|\bsong\b|\btrack\b|\bsection\b/.test(t) || sec) {
      const section = sec === 'verse' ? 'groove' : sec === 'chorus' ? 'drop' : sec === 'outro' ? 'break' : sec ?? 'groove';
      if (/\b(full|whole|entire|complete)\b.*\b(song|track)\b|\barrangement\b/.test(t)) return [{ name: 'generate_song', args: { ...common, ...(common.genre ? {} : { genre: 'house' }) } }];
      return [{ name: 'generate_scene', args: { ...common, section } }];
    }
    const part = partOf(t);
    const keep = /\bkeep (the )?(drums|bass|chords|melody|perc)/.exec(t)?.[2];
    const one = onePad(t);
    return [{ name: 'generate_pattern', args: { ...base, ...common, part: part ?? 'auto', ...(keep ? { keep: [keep] } : {}), ...(one ? { pad: one } : {}) } }];
  }
  return [];
}

/** Split a sentence into clauses and understand each one. Unknown parts are listed in `missed`. */
// typo tolerance: words the commands know. A typo of one of these ("drumm", "veloctiy") is read as the word.
const VOCAB = `drum drums beat groove rhythm perc percussion bass bassline chord chords keys stab stabs arp arpeggio melody lead riff hook
kick kicks snare snares hat hats hihat hihats clap claps rim rims tom toms cowbell shaker open
reference sample samples sound sounds kit pack pads pad group scene scenes song pattern bars bar fill empty
generate make create build write load add swap replace change different another other new random
velocity velocities accent humanize nudge late early shift transpose pitch tune length longer shorter delete clear remove thin reverse
tempo faster slower reverb delay distortion chorus filter compressor sweep fader level volume pan attack release
mutate variation surprise minor major dorian phrygian lydian mixolydian locrian pentatonic dark epic sad happy jazzy
busy dense sparse simple shuffle swing rolls trance pluck pump cascade broken intro drop break outro verse chorus
house deep techno minimal electro garage hiphop boombap trap drill phonk jungle dubstep halftime breakbeat afro amapiano lofi reggaeton dembow jersey disco funk footwork juke ambient downtempo
play stop undo selected every whole mute solo unmute`.split(/\s+/);
/** Ordinary words that look like typos of command words but are not ("loud" is not "load"). */
const PLAIN = new Set(`into keep that what this with then also loud soft step steps more less some down next time note notes from have want need like just only half much very each over under after before when give take fast slow high higher lower last first second third copy paste name left right center middle double triple octave octaves semitone semitones percent quieter louder hard harder softer gate rate start loop vibe feel style genre part parts kind kinds them they their your mine both dope cool nice good make same full song songs tone tones hits hit times bpm`.split(/\s+/));
function lev(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  // edit distance where swapping two letters ("tarp" → "trap") counts as one
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
/** Fix typos of command words. Words in `keep` (your sound names) are never changed. */
export function fixTypos(t: string, keep: string[] = []): string {
  const kw = new Set(keep.flatMap((k) => k.toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean));
  return t.replace(/[a-z]{4,}/g, (w) => {
    if (VOCAB.includes(w) || PLAIN.has(w) || kw.has(w)) return w;
    const max = w.length >= 7 ? 2 : 1;
    let best = '', bd = max + 1;
    for (const v of VOCAB) { if (v.length < 4) continue; const d = lev(w, v, max); if (d < bd) { bd = d; best = v; } }
    return bd <= max ? best : w;
  });
}

export function parseCommand(text: string, keep: string[] = []): { calls: Call[]; missed: string[]; readAs?: string } {
  const t0 = text.toLowerCase().replace(/[!?]/g, '').replace(/\s+/g, ' ').trim();
  if (!t0) return { calls: [], missed: [] };
  const t = fixTypos(t0, keep);
  const readAs = t !== t0 ? t : undefined;
  const parts = t.split(/\s*(?:;|\bthen\b|,\s*and\b|\band then\b|\balso\b|\.\s+)\s*/).filter(Boolean);
  const calls: Call[] = [];
  const missed: string[] = [];
  let lastGroup: string | undefined;
  for (const p of parts) {
    const c = clause(p);
    if (!c.length) { missed.push(p); continue; }
    for (const x of c) {
      if (x.args.group) lastGroup = String(x.args.group);
      else if (lastGroup && ['generate_pattern', 'edit_notes', 'set_pad', 'fader_sweep', 'pattern', 'swap_sample', 'load_sounds', 'listen', 'use_reference'].includes(x.name)) x.args.group = lastGroup;
      calls.push(x);
    }
  }
  return { readAs, calls, missed };
}

/** Human words for a call, shown before it runs. */
export function describe(c: Call): string {
  const a = c.args;
  const g = a.group ? `group ${String(a.group).toUpperCase()}` : 'selected group';
  const pads = a.pads ? (Array.isArray(a.pads) ? a.pads.join(', ') : String(a.pads)) : 'all pads';
  const genre = a.genre ? (GENRES.find((x) => x.id === a.genre)?.name ?? String(a.genre)) : '';
  switch (c.name) {
    case 'generate_pattern': return a.mutate ? `mutate ${g}${a.part && a.part !== 'auto' ? ` ${a.part}` : ''} by ${Math.round(Number(a.mutate) * 100)}%` : `generate ${genre || 'house'} ${a.part && a.part !== 'auto' ? a.part : a.pad ? 'part' : 'parts'}${a.pad ? ` for ${Array.isArray(a.pad) ? `pads ${a.pad.join(' ')}` : a.pad === 'selected' ? 'the selected pad' : /^[0-9.E]$/.test(String(a.pad)) ? `pad ${a.pad}` : `"${a.pad}"`}` : ''} in ${g}${a.bars ? `, ${a.bars} bars` : ''}${a.keep ? `, keep ${(a.keep as string[]).join(', ')}` : ''}`;
    case 'generate_song': return `whole ${genre || 'house'} song: intro · groove · break · drop · outro`;
    case 'make_variation': return `${a.kind === 'fill' ? 'drum fill' : 'B-part'} variation of ${g} on the next free pattern`;
    case 'generate_scene': return `new ${a.section ?? 'groove'} scene${genre ? `, ${genre}` : ''}`;
    case 'edit_notes': return `${String(a.op).replace('_', ' ')} on ${pads} in ${g}${a.value != null ? ` → ${a.value}` : a.amount != null ? ` (${a.amount})` : ''}`;
    case 'set_pad': return `sound edit ${pads} in ${g}: ${Object.entries(a).filter(([k]) => !['group', 'pads', 'relative'].includes(k)).map(([k, v]) => `${k} ${a.relative && typeof v === 'number' && v > 0 ? '+' : ''}${v}`).join(', ')}`;
    case 'set_fx': return a.type === 'off' ? 'master FX off' : `master FX ${a.type}${a.x != null ? ` at ${Math.round(Number(a.x) * 100)}%` : ''}`;
    case 'fader_sweep': return `${a.param} fader sweep in ${g}`;
    case 'set_tempo': return a.bpm ? `tempo ${a.bpm} BPM` : `tempo ${Number(a.change) > 0 ? '+' : ''}${a.change} BPM`;
    case 'pattern': return a.op === 'set_bars' ? `${g} pattern → ${a.value} bars` : `${String(a.op).replace(/_/g, ' ')} ${g} pattern`;
    case 'scenes': return a.op === 'set_song' ? `song order ${(a.order as number[]).join(' → ')}` : a.op === 'select' ? `go to scene ${a.value}` : `${a.op} scene`;
    case 'use_reference': return `make ${a.parts ? (a.parts as string[]).join(' + ') : 'the pattern'} in ${g} like the reference track (its tempo, key and groove)`;
    case 'load_sounds': return `load ${a.genre ? `${a.genre} ` : ''}${a.parts ? (a.parts as string[]).join(' + ') : 'fitting'} sounds from your KO II library into empty pads in ${g}`;
    case 'listen': return a.op === 'clear' ? 'hear every pad again' : `${a.op} ${a.pads ? pads : 'all pads'} in ${g} (listening only)`;
    case 'swap_sample': return a.pads === 'all' ? `new sounds on every pad in ${g}${a.query && a.query !== 'similar' ? ` (${a.query})` : ' (same kinds)'}` : `swap the sample on ${pads === 'selected' ? 'the selected pad' : pads} in ${g} → ${!a.query || a.query === 'similar' ? 'another one of the same kind' : `"${a.query}"`}`;
    case 'transport': return String(a.op);
    default: return c.name;
  }
}
