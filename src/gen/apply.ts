import { barTicks, emptyPattern, GROUP_IDS, GroupId, Note, Scene } from '../format/project';
import { useStore } from '../store';
import { defaultPartsFor, fillKit } from './kit';
import { GenOpts, generatePattern, guessPart, mutate, padRoles, Part, partOfRole, Role } from './generate';

export type Section = 'intro' | 'groove' | 'break' | 'drop';

const rolesFor = (g: GroupId): Role[] => {
  const s = useStore.getState();
  return padRoles(s.project.groups[g].pads, (slot) => s.library[slot]?.name);
};

/**
 * Generate into the pattern the current scene plays for a group. Undo brings the old one back.
 * auto = every part the group's sounds can play; one part = only that part's pads change.
 * locks keep the notes of those parts; mutate (0..1) blends the new take into what is there.
 */
export function generateIntoCurrent(o: Omit<GenOpts, 'barTicks' | 'part'>, part: Part | 'auto', extra: { locks?: Part[]; mutate?: number; onlyPad?: number; onlyPads?: number[]; noFill?: boolean } = {}) {
  const s0 = useStore.getState();
  const snap0 = JSON.stringify(s0.project);
  const undo0 = s0.undo;
  // empty pads? load fitting sounds from the KO II library first (same undo step)
  let loaded: string[] = [];
  let loadMsg = '';
  const onlyList = extra.onlyPads?.length ? [...new Set(extra.onlyPads)] : extra.onlyPad != null ? [extra.onlyPad] : null;
  if (onlyList && !extra.noFill && part !== 'auto') {
    // picked pads that have no sound yet: put a fitting sound on them first
    const g0 = s0.group;
    if (onlyList.some((i) => !s0.project.groups[g0].pads[i]?.slot)) {
      const f = fillKit(g0, [part], o.genre, false, o.seed, onlyList);
      loaded = f.filled;
      loadMsg = f.message;
    }
  }
  if (!onlyList && !extra.noFill) {
    const g0 = s0.group;
    const r0 = rolesFor(g0);
    const empty = s0.project.groups[g0].pads.every((p) => !p.slot);
    const want: Part[] = part === 'auto' ? (empty ? defaultPartsFor(g0) : []) : [part];
    const missing = want.filter((pt) => !r0.some((r) => partOfRole(r) === pt || (pt === 'arp' && (r === 'lead' || r === 'keys')) || (pt === 'melody' && r === 'keys') || (pt === 'chords' && r === 'lead')));
    if (missing.length && s0.project.groups[g0].pads.some((p) => !p.slot)) {
      const f = fillKit(g0, missing, o.genre, false, o.seed);
      loaded = f.filled;
      loadMsg = f.message;
    }
  }
  const s = useStore.getState();
  const { group } = s;
  const sceneIdx = Math.min(s.scene, s.project.scenes.length - 1);
  const sc = s.project.scenes[sceneIdx];
  const patNo = sc.patterns[GROUP_IDS.indexOf(group)];
  const only = onlyList ? new Set(onlyList.filter((i) => s.project.groups[group].pads[i]?.slot)) : null;
  const allRoles = rolesFor(group);
  // picked pads: the generator only sees those sounds, the rest of the group stays as it is
  const roles: Role[] = !only ? allRoles : allRoles.map((r, i) => (only.has(i) ? r : 'none'));
  const locks = new Set(!only ? (extra.locks ?? []) : []);
  let parts: Part[] = only ? (part === 'auto' ? [...new Set([...only].map((i) => padPart(allRoles[i])))] : [part]) : part === 'auto' ? groupParts(roles, 'groove', new Set()) : [part];
  if (!parts.length) parts = [guessPart(roles)];
  if (part === 'auto') parts = parts.filter((p) => !locks.has(p));
  const pads = !only ? s.project.groups[group].pads : s.project.groups[group].pads.map((p, i) => (only.has(i) ? p : { ...p, slot: 0 }));
  const pickFor = (pt: Part) => (only ? ([...only].find((i) => padPart(allRoles[i]) === pt || (pt === 'arp' && padPart(allRoles[i]) === 'melody')) ?? [...only][0]) : s.pad);
  const old = s.project.groups[group].patterns[patNo];
  const res = parts.map((pt, k) => generatePattern({ ...o, styleSeed: o.seed, seed: o.seed + k * 7, part: pt, barTicks: barTicks(sc) }, pads, roles, pickFor(pt)));
  const fresh = res.flatMap((r) => r.pattern.notes).filter((n) => !only || only.has(n.pad));
  const newPads = new Set(fresh.map((n) => n.pad));
  // which old notes this take replaces
  const replaced = (pad: number) => {
    if (only) return only.has(pad);
    const pp = partOfRole(roles[pad]);
    if (pp && locks.has(pp)) return false;
    if (part === 'auto') return true;
    return newPads.has(pad) || pp === part;
  };
  const keep = (old?.notes ?? []).filter((n) => !replaced(n.pad));
  const before = (old?.notes ?? []).filter((n) => replaced(n.pad));
  const L = o.bars * barTicks(sc);
  const body = extra.mutate ? mutate(before.filter((n) => n.tick < L), fresh, extra.mutate, o.seed) : fresh;
  const notes = [...keep.filter((n) => n.tick < L), ...body].sort((a, b) => a.tick - b.tick).slice(0, 255);
  const pattern = { bars: o.bars, notes, auto: (old?.auto ?? []).filter((a) => a.tick < L), extra: old?.extra ?? [] };
  s.edit((p) => { p.groups[group].patterns[patNo] = pattern; });
  if (loaded.length) useStore.setState({ undo: [...undo0.slice(-60), snap0], redo: [] });
  const msg = only ? (fresh.length ? '' : 'Nothing was written for the picked pads. Try another part.') : (fresh.length ? '' : loadMsg) || res.map((r) => r.message).filter(Boolean).join(' ');
  return { pattern, loaded, message: msg, part: parts.join(' + ') || 'nothing (all locked)', groove: res.find((r) => r.detail)?.detail, label: `${group.toUpperCase()}${String(patNo).padStart(2, '0')}` };
}

/** The part that fits one pad's sound (pling chord → chords, kick → drums). */
export function padPart(r: Role): Part {
  return partOfRole(r) ?? 'melody';
}

/** Which parts each group plays in a section, from the group's sounds. */
export function groupParts(roles: Role[], section: Section, used: Set<Part>): Part[] {
  const has = (...r: Role[]) => r.some((x) => roles.includes(x));
  const drumN = roles.filter((r) => ['kick', 'snare', 'clap', 'hat', 'ohat'].includes(r)).length;
  const out: Part[] = [];
  const want = (p: Part) => { if (!used.has(p)) { out.push(p); used.add(p); } };
  if (drumN >= 2) want('drums');
  else if (has('perc', 'rim', 'tom') && section !== 'intro') want('perc');
  if (has('bass') && section !== 'intro' && section !== 'break') want('bass');
  if (has('keys')) want('chords');
  if (has('lead') && section !== 'intro') want('melody');
  return out;
}

/** Add a new scene and fill every group from its sounds. */
export function generateScene(o: Omit<GenOpts, 'barTicks' | 'part' | 'section'>, section: Section, opts: { noFill?: boolean } = {}) {
  const s = useStore.getState();
  if (s.project.scenes.length >= 99) { s.notify('The KO II holds at most 99 scenes.', 'error'); return null; }
  // empty groups get fitting sounds from the KO II library first (A drums, B bass, C chords, D melody)
  const before = JSON.stringify(s.project);
  const undo0 = s.undo;
  let loaded = 0;
  if (!opts.noFill) for (const g of GROUP_IDS) if (s.project.groups[g].pads.every((p) => !p.slot)) loaded += fillKit(g, defaultPartsFor(g), o.genre, false, o.seed + GROUP_IDS.indexOf(g)).filled.length;
  const used = new Set<Part>();
  const plan = GROUP_IDS.map((g) => ({ g, roles: rolesFor(g) })).map((x) => ({ ...x, parts: groupParts(x.roles, section, used) }));
  // nothing named? put drums on the first group with sounds (default KO II layout)
  if (!plan.some((x) => x.parts.length)) {
    const first = plan.find((x) => s.project.groups[x.g].pads.some((p) => p.slot));
    if (first) first.parts = ['drums'];
  }
  const last = s.project.scenes[s.project.scenes.length - 1];
  const sig = { num: last?.num ?? 4, den: last?.den ?? 4 };
  const summary: string[] = [];
  s.edit((p) => {
    const nums = GROUP_IDS.map((g) => {
      let n = 1;
      while (n < 99 && (p.groups[g].patterns[n]?.notes.length || p.scenes.some((x) => x.patterns[GROUP_IDS.indexOf(g)] === n))) n++;
      return n;
    }) as Scene['patterns'];
    plan.forEach(({ g, roles, parts }, gi) => {
      let notes: Note[] = [];
      parts.forEach((part, k) => {
        const r = generatePattern({ ...o, styleSeed: o.seed, seed: o.seed + gi * 101 + k * 7, part, section, barTicks: barTicks(sig) }, p.groups[g].pads, roles, 0);
        notes = notes.concat(r.pattern.notes);
      });
      notes.sort((a, b) => a.tick - b.tick);
      p.groups[g].patterns[nums[gi]] = { ...emptyPattern(o.bars), notes: notes.slice(0, 255) };
      if (parts.length) summary.push(`${g.toUpperCase()} ${parts.join(' + ')}`);
    });
    p.scenes.push({ patterns: nums, ...sig });
    p.song.push(p.scenes.length);
  });
  useStore.setState({ scene: useStore.getState().project.scenes.length - 1, ...(loaded ? { undo: [...undo0.slice(-60), before], redo: [] } : {}) });
  return summary;
}

/** Song sections in play order: [scene section, how many times the song plays it]. outro is played like a light intro. */
export type SongPart = 'intro' | 'groove' | 'break' | 'drop' | 'outro';
export const SONG_PLAN: SongPart[] = ['intro', 'groove', 'break', 'drop', 'outro'];
export const SONG_ORDER: SongPart[] = ['intro', 'groove', 'groove', 'break', 'drop', 'drop', 'outro'];

/** The project is still the empty default: one scene, no notes anywhere. */
const isBlank = (p: { scenes: Scene[]; groups: Record<GroupId, { patterns: Record<number, { notes: Note[] } | undefined> }> }) =>
  p.scenes.length <= 1 && GROUP_IDS.every((g) => Object.values(p.groups[g].patterns).every((x) => !x || !x.notes.length));

/**
 * Make a whole song in one go: intro, groove, break, drop and outro as new scenes that share one groove and
 * chord progression, plus the song order (intro · groove ×2 · break · drop ×2 · outro). One undo step.
 * A blank project is replaced, otherwise the song is added after what is there.
 */
export function generateSong(o: Omit<GenOpts, 'barTicks' | 'part' | 'section'>, opts: { noFill?: boolean } = {}) {
  const s = useStore.getState();
  const blank = isBlank(s.project);
  const free = 99 - (blank ? 0 : s.project.scenes.length);
  if (free < SONG_PLAN.length) { s.notify(`A song needs ${SONG_PLAN.length} free scenes. The KO II holds at most 99.`, 'error'); return null; }
  const before = JSON.stringify(s.project);
  const undo0 = s.undo;
  if (!opts.noFill) for (const g of GROUP_IDS) if (s.project.groups[g].pads.every((p) => !p.slot)) fillKit(g, defaultPartsFor(g), o.genre, false, o.seed + GROUP_IDS.indexOf(g));
  const st = useStore.getState();
  const roles = Object.fromEntries(GROUP_IDS.map((g) => [g, rolesFor(g)])) as Record<GroupId, Role[]>;
  const last = st.project.scenes[st.project.scenes.length - 1];
  const sig = { num: last?.num ?? 4, den: last?.den ?? 4 };
  let used: string[] = [];
  let firstNew = 0;
  st.edit((p) => {
    if (blank) { p.scenes = []; p.song = []; for (const g of GROUP_IDS) p.groups[g].patterns = {} as typeof p.groups[GroupId]['patterns']; }
    firstNew = p.scenes.length;
    const sceneOf: Partial<Record<SongPart, number>> = {};
    for (const part of SONG_PLAN) {
      const section: Section = part === 'outro' ? 'intro' : part;
      const usedParts = new Set<Part>();
      const plan = GROUP_IDS.map((g) => ({ g, parts: groupParts(roles[g], section, usedParts) }));
      if (!plan.some((x) => x.parts.length)) {
        const first = plan.find((x) => p.groups[x.g].pads.some((pd) => pd.slot));
        if (first) first.parts = ['drums'];
      }
      const nums = GROUP_IDS.map((g) => {
        let n = 1;
        while (n < 99 && (p.groups[g].patterns[n]?.notes.length || p.scenes.some((x) => x.patterns[GROUP_IDS.indexOf(g)] === n))) n++;
        return n;
      }) as Scene['patterns'];
      plan.forEach(({ g, parts }, gi) => {
        let notes: Note[] = [];
        parts.forEach((pt, k) => {
          // same styleSeed for every section: one groove and one chord progression for the whole song
          const r = generatePattern({
            ...o, styleSeed: o.seed, seed: o.seed + gi * 101 + k * 7 + SONG_PLAN.indexOf(part) * 1009, part: pt, section, barTicks: barTicks(sig),
            density: Math.min(1, o.density + (part === 'drop' ? 0.15 : part === 'outro' ? -0.15 : 0)), fill: part !== 'outro' && o.fill,
          }, p.groups[g].pads, roles[g], 0);
          notes = notes.concat(r.pattern.notes);
        });
        notes.sort((a, b) => a.tick - b.tick);
        p.groups[g].patterns[nums[gi]] = { ...emptyPattern(o.bars), notes: notes.slice(0, 255) };
      });
      p.scenes.push({ patterns: nums, ...sig });
      sceneOf[part] = p.scenes.length;
      used = plan.filter((x) => x.parts.length).map((x) => `${x.g.toUpperCase()} ${x.parts.join('+')}`);
    }
    p.song = [...p.song, ...SONG_ORDER.map((x) => sceneOf[x]!)].slice(0, 99);
  });
  useStore.setState({ scene: firstNew, undo: [...undo0.slice(-60), before], redo: [] });
  return { first: firstNew + 1, scenes: SONG_PLAN.length, order: SONG_ORDER, groups: used };
}

export type VariationKind = 'b' | 'fill';

/**
 * A variation of the pattern the current scene plays for this group, written to the next free pattern.
 * b = keeps about half and adds new notes in the same style; fill = same pattern, the last bar ends with a drum fill.
 * Adds a scene right after the current one in the song that plays it, and selects that scene. One undo step.
 */
export function makeVariation(o: Omit<GenOpts, 'barTicks' | 'part'>, kind: VariationKind, amount = 0.5) {
  const s = useStore.getState();
  const { group } = s;
  const gi = GROUP_IDS.indexOf(group);
  const sceneIdx = Math.min(s.scene, s.project.scenes.length - 1);
  const sc = s.project.scenes[sceneIdx];
  const srcNo = sc.patterns[gi];
  const src = s.project.groups[group].patterns[srcNo];
  const label = (n: number) => `${group.toUpperCase()}${String(n).padStart(2, '0')}`;
  if (!src?.notes.length) return { error: `${label(srcNo)} is empty. Generate or play something first.` };
  if (s.project.scenes.length >= 99) return { error: 'The KO II holds at most 99 scenes.' };
  let n = 1;
  while (n <= 99 && (s.project.groups[group].patterns[n]?.notes.length || s.project.scenes.some((x) => x.patterns[gi] === n))) n++;
  if (n > 99) return { error: `Group ${group.toUpperCase()} has no free pattern left (99 max).` };
  const roles = rolesFor(group);
  const pads = s.project.groups[group].pads;
  const bt = barTicks(sc);
  const bars = src.bars;
  const L = bars * bt;
  const old = src.notes.filter((x) => x.tick < L);
  const drumPad = (pad: number) => { const pt = partOfRole(roles[pad]); return pt === 'drums' || pt === 'perc' || (!pt && roles.filter((r) => ['kick', 'snare', 'clap', 'hat', 'ohat'].includes(r)).length >= 2); };
  let notes: Note[];
  if (kind === 'b') {
    // the parts this pattern already plays, generated fresh in the same style, then blended in
    const partsNow = [...new Set(old.map((x) => padPart(roles[x.pad])))];
    const fresh = partsNow.flatMap((pt, k) => generatePattern({ ...o, bars, styleSeed: o.seed, seed: o.seed + 31 + k * 7, part: pt, barTicks: bt }, pads, roles, old.find((x) => padPart(roles[x.pad]) === pt)?.pad ?? s.pad).pattern.notes)
      .filter((x) => old.some((y) => y.pad === x.pad) || partsNow.includes(padPart(roles[x.pad])));
    notes = mutate(old, fresh, amount, o.seed + 1);
    if (notes.length === old.length && notes.every((x, i) => x === old[i])) notes = mutate(old, fresh, 0.8, o.seed + 2);
  } else {
    // fill: everything stays, the drum notes of the last bar's last beat are replaced by a fill
    const fb = Math.max(2, bars);
    const fillStart = (bars - 1) * bt + Math.floor(bt * 0.75 / 24) * 24;
    const gen = generatePattern({ ...o, bars: fb, fill: true, styleSeed: o.seed, seed: o.seed + 53, part: 'drums', barTicks: bt, rolls: Math.max(o.rolls ?? 0, 0.4) }, pads, roles, s.pad).pattern.notes;
    const shift = (fb - bars) * bt;
    const fillNotes = gen.filter((x) => x.tick - shift >= fillStart && x.tick - shift < L && drumPad(x.pad)).map((x) => ({ ...x, tick: x.tick - shift }));
    if (!fillNotes.length) return { error: 'No drum sounds in this group for a fill. Try the B-part.' };
    notes = [...old.filter((x) => !(x.tick >= fillStart && drumPad(x.pad))), ...fillNotes];
  }
  notes = notes.sort((a, b) => a.tick - b.tick).slice(0, 255);
  let newScene = 0;
  s.edit((p) => {
    p.groups[group].patterns[n] = { bars, notes, auto: (src.auto ?? []).filter((a) => a.tick < L), extra: src.extra ?? [] };
    const pats = [...sc.patterns] as Scene['patterns'];
    pats[gi] = n;
    p.scenes.push({ ...sc, patterns: pats });
    newScene = p.scenes.length; // 1-based
    const at = p.song.indexOf(sceneIdx + 1);
    if (at >= 0) p.song.splice(at + 1, 0, newScene);
    else p.song.push(newScene);
    p.song = p.song.slice(0, 99);
  });
  useStore.setState({ scene: newScene - 1 });
  return { label: label(n), from: label(srcNo), scene: newScene, notes: notes.length };
}
