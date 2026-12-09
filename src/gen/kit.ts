// Fill empty pads with fitting samples from the KO II's own sample library (no AI, no internet).
import { GroupId, PAD_LABELS } from '../format/project';
import { useStore } from '../store';
import { loadSlotAudio } from '../controller';
import { Part, Role, roleOf, rng } from './generate';

/** Where each kind of sound goes: drums on the KO II default layout ('.' kick, '0' snare, 'E' hat…), melodic sounds on the top row. */
const PLACE: Partial<Record<Role, number[]>> = {
  kick: [9], snare: [10], hat: [11], ohat: [6], clap: [7], rim: [8],
  perc: [3, 4, 5], tom: [4, 5, 3],
  bass: [0, 1, 2, 3], keys: [1, 0, 2, 4], lead: [2, 1, 0, 5],
};

const NEEDS: Record<Part, Role[]> = {
  drums: ['kick', 'snare', 'hat', 'clap', 'ohat'],
  perc: ['perc', 'rim', 'tom'],
  bass: ['bass'],
  chords: ['keys'],
  melody: ['lead'],
  arp: ['lead'],
};
/** If the library has no sound of that kind, try these. */
const ALT: Partial<Record<Role, Role[]>> = { clap: ['snare'], ohat: ['hat'], lead: ['keys'], keys: ['lead'], perc: ['rim', 'tom'], rim: ['perc'], tom: ['perc'] };

/** Words that suit a style, preferred when picking samples. */
const STYLE_WORDS: Record<string, string[]> = {
  trap: ['808', 'trap'], drill: ['808', 'drill'], phonk: ['808', 'cowbell', 'phonk'],
  house: ['909', 'house'], deephouse: ['909', 'deep', 'house'], techno: ['909', 'techno', 'industrial'], minimal: ['909', 'minimal', 'click'],
  electro: ['808', 'electro'], ukg: ['909', 'garage'], boombap: ['vinyl', 'dusty', 'boom', 'break', 'lofi', 'jazz'], lofi: ['lofi', 'vinyl', 'dusty', 'rhodes', 'epiano'],
  dnb: ['break', 'amen', 'dnb', 'reese'], jungle: ['break', 'amen', 'jungle', 'reese'], dubstep: ['dub', 'wobble', 'growl'], breaks: ['break'],
  afro: ['afro', 'conga', 'shaker'], amapiano: ['log', 'piano', 'shaker'], dembow: ['dembow', 'reggaeton'], jersey: ['jersey', 'bed'],
  disco: ['disco', 'funk', 'string'], footwork: ['808', 'juke'], ambient: ['pad', 'ambient', 'string'],
};

export interface FillResult { filled: string[]; message: string }

/** Load sounds for these parts into a group's empty pads (or replace them with `replace`). Pads that already have sounds stay. */
export function fillKit(group: GroupId, parts: Part[], genre?: string, replace = false, seed = Date.now(), only?: number[]): FillResult {
  const s = useStore.getState();
  const lib = Object.values(s.library).filter((e) => e?.name && (e.onDevice || e.local));
  if (!lib.length) return { filled: [], message: 'Your KO II sample library is not loaded, so I can’t pick sounds. Connect the KO II (or open the demo device or a backup) first.' };
  const pads = s.project.groups[group].pads;
  const roles = pads.map((p) => (p.slot ? roleOf(s.library[p.slot]?.name) : 'none'));
  const r = rng(seed);
  const words = STYLE_WORDS[(genre ?? '').replace(/[^a-z]/g, '')] ?? STYLE_WORDS[genre ?? ''] ?? [];
  const used = new Set(pads.map((p) => p.slot).filter(Boolean));
  const taken = new Set<number>();
  const plan: { pad: number; slot: number; name: string }[] = [];
  const byRole = (want: Role) => { const c = lib.filter((e) => roleOf(e.name) === want && !used.has(e.slot)); return c.length || !only ? c : lib.filter((e) => roleOf(e.name) === want); };
  const choose = (cands: typeof lib) => {
    if (!cands.length) return undefined;
    const styled = cands.filter((e) => words.some((w) => e.name.toLowerCase().includes(w)));
    const pool = styled.length && r() < 0.85 ? styled : cands;
    return pool[Math.floor(r() * pool.length) % pool.length];
  };
  for (const part of parts) {
    for (const want of NEEDS[part]) {
      // the group already has this kind of sound (and we're not replacing): keep it
      if (!replace && !only && roles.includes(want)) continue;
      const pad = only ? only.find((i) => !pads[i]?.slot && !taken.has(i)) : replace && roles.includes(want) ? roles.indexOf(want) : (PLACE[want] ?? []).concat(pads.map((_, i) => i)).find((i) => !pads[i].slot && !taken.has(i));
      if (pad == null) continue;
      let hit = choose(byRole(want));
      for (const alt of ALT[want] ?? []) if (!hit && (want !== 'clap' && want !== 'ohat')) hit = choose(byRole(alt));
      if (!hit) continue;
      taken.add(pad); used.add(hit.slot);
      plan.push({ pad, slot: hit.slot, name: hit.name });
      roles[pad] = want;
    }
  }
  if (!plan.length) return { filled: [], message: parts.length ? `No free pads or no fitting ${parts.join('/')} sounds in your library for group ${group.toUpperCase()}.` : '' };
  s.edit((p) => {
    for (const x of plan) {
      const e = useStore.getState().library[x.slot];
      Object.assign(p.groups[group].pads[x.pad], { slot: x.slot, trimStart: 0, trimLength: e?.frames ?? 0 });
    }
  });
  for (const x of plan) void loadSlotAudio(x.slot).catch(() => undefined);
  return { filled: plan.map((x) => `${PAD_LABELS[x.pad] === 'E' ? '⏎' : PAD_LABELS[x.pad]} ${x.name}`), message: '' };
}

/** What an empty group plays when you ask for "auto": the usual KO II split (A drums, B bass, C chords, D melody). */
export function defaultPartsFor(group: GroupId): Part[] {
  return ({ a: ['drums'], b: ['bass'], c: ['chords'], d: ['melody'] } as Record<GroupId, Part[]>)[group];
}
