// One page that explains what KO2 Studio is and how to use it. Short cards, no inner scrolling.
import { FloatWin } from './FloatWin';

const CARDS: [string, string[]][] = [
  ['What it is', [
    'A studio in your browser for the TE EP-133 K.O. II.',
    'Make beats here, hear them right away, then save them to your KO II.',
    'It only uses things the real KO II can store and play, so what you hear here is what the device plays.',
  ]],
  ['Connect the KO II', [
    'Use Chrome or Edge on a computer and plug the KO II in with USB-C.',
    'Click connect and allow MIDI. Your projects and sounds load in.',
    'No device? Everything still works offline with the demo sounds.',
    'iPad: works for making beats, but it cannot talk to the KO II (no web MIDI).',
  ]],
  ['Make a beat', [
    'Pick a group A B C D, then click steps in the sequencer.',
    'Drag a step sideways to nudge it. Right-click a step for velocity, note and length.',
    'Open the lane under the grid to draw velocity, notes or fader moves.',
    'Space plays and stops. Pads play with 7 8 9 4 5 6 1 2 3 . 0 Enter.',
  ]],
  ['Generate', [
    'The generator writes a pattern or a whole scene in a style (house, trap, techno…).',
    'Pick only some sounds by clicking their chips. Lock parts you like and press again.',
    'Change a knob and it updates live. Mutate makes small variations.',
    'Empty pads get fitting sounds from your library automatically.',
  ]],
  ['Ask', [
    'Type what you want, like "trap drums on group a, then 140 bpm".',
    'Simple commands work offline with no AI.',
    'Turn AI on (⚙) with your own key from Claude, OpenAI, Gemini, DeepSeek and others to say anything in your own words.',
    'Your key stays in this browser only.',
  ]],
  ['Sounds', [
    'Samples tab: your KO II library. Click a pad name ▲ ▼ to swap its sound.',
    'SAMPLE opens sound edit (trim, pitch, attack, release, pan). KEYS opens the keyboard.',
    'Ask can swap sounds too: "use a different sound for piano".',
  ]],
  ['Voice', [
    '🎙 voice: sing a melody or arp onto the selected pad, or beatbox kick / snare / hat.',
    'Measure the delay once (clap 8×). Then record: one bar to get ready, then one loop.',
    'Timing correct, in key and octave fix the take; keep or record again.',
  ]],
  ['Save to the KO II', [
    'Save writes one project slot. It backs up that slot first and checks the result.',
    'Tip: save to a spare slot (like 9) the first time.',
    'Not saved to the device: swing, mute and solo. They are for listening in the app.',
  ]],
  ['Undo and windows', [
    '↶ ↷ or ⌘Z undo and redo. "history" lists every step; click one to go back.',
    'Windows can be dragged, resized, minimized to the bottom-left, or made full screen.',
    'Your work is kept in this browser between visits.',
  ]],
];

export function GuideWin({ onClose }: { onClose: () => void }) {
  return (
    <FloatWin id="guide" title="guide · how KO2 studio works" className="guidewin" autoHeight def={{ x: Math.max(8, Math.round(window.innerWidth / 2 - 520)), y: 70, w: Math.min(1040, window.innerWidth - 16), h: 600 }} onClose={onClose} closeTitle="close">
      <div className="guide">
        {CARDS.map(([h, lines]) => (
          <section key={h}>
            <h3>{h}</h3>
            <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
          </section>
        ))}
      </div>
    </FloatWin>
  );
}
