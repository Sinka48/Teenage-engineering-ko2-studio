# KO2 Studio

> [!IMPORTANT]
> **Unofficial, fan-made project. Not affiliated with, endorsed by or supported by teenage engineering.**
> “teenage engineering”, EP-133 and K.O. II are trademarks of teenage engineering AB and are used here only
> to describe the hardware this app works with. All artwork, sounds and fonts in this project are original or
> open-licensed; no factory sounds or TE assets are included.

**An unofficial browser companion studio for the teenage engineering EP-133 K.O. II.**
Sequence patterns, build scenes and songs, manage samples and sync with the device over USB, right in Chrome,
fully offline, no install.

**▶ Open it: [sinka48.github.io/Teenage-engineering-ko2-studio](https://sinka48.github.io/Teenage-engineering-ko2-studio/)**

Made by **s1nka** ([@Sinka48](https://github.com/Sinka48)).

![Sequencer with the device panel](docs/screenshots/sequencer.png)

## Who it is for

KO II owners who want a bigger screen for their beats: edit every step, note, length and fader move with a mouse
and keyboard, arrange scenes into a song, organise the 999 sample slots, and send it all back to the device.
The rule of the project: **it only does what the real KO II can store and play**, so what you make here sounds
the same on the device.

## Use it

1. Open **[the web app](https://sinka48.github.io/Teenage-engineering-ko2-studio/)** in **Google Chrome** or **Microsoft Edge**
   (desktop). Safari and Firefox can edit and play, but cannot talk to the KO II (no WebMIDI with SysEx).
2. Press **tap for sound** and **play** to hear the built-in demo kit, or **demo device** to try everything
   with a simulated KO II.
3. Plug in the KO II with USB-C and press **connect KO II**. Allow MIDI access when Chrome asks.
4. Load a project from the device, edit it, then **save to KO II**. For the first save use a spare slot (e.g. 9).

### Offline

The whole app is a single HTML file. Download `KO2-Studio.html` from the
[latest release](https://github.com/Sinka48/Teenage-engineering-ko2-studio/releases/latest) (or build it yourself, below), save it
anywhere and double-click it in Chrome — it works without internet. Only the optional voice-to-notes engine is
fetched from the web the first time you use it.

## What it does

- **Device panel.** Laid out like the KO II with its own legends. SOUND (SHIFT: sound edit, − / + pick the
  page: sound, trim, envelope, time, MIDI, mute group), MAIN (SHIFT: commit), TEMPO (knob X BPM, knob Y
  metronome; press again for the time signature), KEYS, FADER (+ a pad picks LEVEL, PITCH, TIME, LPF, HPF, →FX,
  ATK, REL, PAN, TUNE, VEL or MOD), SHIFT, groups A–D (SHIFT + A empty pattern, B undo, C copy, D paste),
  SAMPLE, FX (SHIFT: output compressor, + sidechain), ERASE (+ a pad, or + FADER to clear fader moves),
  − / +, RECORD and PLAY. The display shows what the device would, plus its status icons.
  Keyboard: `7 8 9 4 5 6 1 2 3 . 0 ⏎` pads, `a b c d` groups, `shift`, `- +`, `space` play, `⌘Z` undo.
- **Sequencer.** A 12-pad step grid per pattern, 1–99 bars, following each scene's time signature.
  Lanes under the grid: velocity, note (pitch per step), length (for key and legato pads) and the
  group's fader moves (draw them, right-click to remove). Live recording with RECORD stores held
  note lengths and fader moves (every 6 ticks), like the device.
- **Sound edit.** Waveform with IN / OUT markers for trim, play mode (one-shot, key, legato), pan,
  level, pitch, attack, release, time mode (off, BPM, bar, reverse), MIDI channel, root note, mute group.
- **FX / faders.** Each group's fader parameter and position, the master effect (delay, reverb,
  distortion, chorus, filter, compressor) with its two knobs, the output compressor and the sidechain
  (source pads, ducked groups, length, shape). These live in the KO II project, so they can be edited
  once the project has come from a KO II (load it, or import a .ppak backup).
- **Sync.** With a KO II connected, “sync” sends MIDI start, stop and clock, so the KO II plays its own
  project in time with the app. Turn on MIDI clock input in the KO II's system settings.
- **Tracks / song.** Four group lanes across the song order. You can edit scenes (one pattern per
  group, up to 99 scenes), reorder the song, mute groups, and play a scene loop or the whole song.
- **Samples.** All 999 slots in the KO II's own folders (kick, snare and so on). You can listen,
  drag a sample onto a pad, and import WAV, AIFF, MP3 or FLAC files. Imports are converted to the device format:
  46,875 Hz, 16-bit, up to 20 s.
- **Projects.** Projects auto-save in the browser. You can import a `.pak`/`.ppak` backup or
  export the current project as `.ppak`. You can load from or save to KO II projects 1–9.
- **Demo device.** A simulated KO II, so you can try connect, load and save without hardware.
- **Generator.** Make a pattern, a scene or a whole song in 21 styles (house, techno, trap, drum & bass,
  amapiano, lo-fi and more), with groove, section, length, key and density controls. Lock what you like,
  mutate the rest, or press “surprise me”. It only writes notes the KO II plays back the same way.
- **Ask.** Type a command (“make the hats busier”, “add a break scene”). Simple commands are understood offline.
  For free-form asks you can turn on an AI model from the provider you pick (Anthropic Claude, OpenAI, Gemini,
  OpenRouter, a local Ollama/LM Studio server and others) with **your own API key**.
- **Voice.** Sing a melody or beatbox a rhythm and it becomes KO II notes on the selected pad (runs in the
  browser with Spotify's Basic Pitch model; no audio leaves your computer).
- **Windows and history.** Panels can float, dock, minimise and resize; full undo/redo history.

![Generator and song view](docs/screenshots/generator-song.png)

![Sample library](docs/screenshots/samples.png)

## Saving to the KO II — how it stays safe

The project format is unofficial, so every write is guarded:

1. Samples that exist only in the browser are uploaded first, into free slots.
   An existing KO II sound is never overwritten.
2. The project slot you're replacing is **read and stored as a backup**
   (Projects → Backups, downloadable as `.ppak` for the official EP Sample Tool).
3. The new project is built **on top of the device's own copy** of that slot,
   so tempo, FX settings and anything this app doesn't understand are kept.
4. Firmware rules from community research are enforced. Pad and pattern header
   byte 0 stay 0, every scene references real patterns for all four groups, and the app
   never invents a `settings` file.
5. After writing, the project is **read back and compared byte by byte**. Then
   the KO II is told to reload it.
6. If the device ever reports an internal error, all transfers stop
   immediately and you're asked to power-cycle it.

Tips:

- For the first save, use a spare slot (for example 9) and check it on the device.
- Keep the KO II connected until the progress bar finishes.
- Give the device a few seconds after a save before pressing play on it.
- A brand-new project saved to a slot that has never had its tempo set keeps the
  device's tempo. Set the BPM on the KO II once, and later saves keep yours.

## Privacy and API keys

- Everything stays in your browser (IndexedDB / localStorage). There is no server and no account.
- The AI option in **Ask** is off by default. If you turn it on, you paste **your own** API key; it is stored
  only in this browser's localStorage and sent only to the provider you picked. No key is bundled in the app
  or in this repository.
- Microphone audio for **Voice** is analysed locally and never uploaded.

## Build from source

Requires Node.js 22+.

```sh
npm install
npm run dev        # http://localhost:5173 with hot reload
npm test           # format, protocol and generator tests against a simulated KO II
npm run build      # dist/index.html — the single offline file
npm run build:ml   # dist/ml/ — optional voice-to-notes engine (Basic Pitch + TensorFlow.js)
```

Pushing to `main` runs the tests, publishes `dist/` to the `gh-pages` branch (GitHub Pages) and refreshes the release
(`.github/workflows/pages.yml`).

Tech: TypeScript, React, Zustand, Vite (single-file build), Web Audio, WebMIDI (TE SysEx file protocol).

## Limits (for now)

- Swing, scale and key are global device settings and can't be set over USB.
- Master FX, output and sidechain settings, and fader assignments, are only stored when the project
  came from a KO II (the app never invents those files). Punch-in FX are kept as they are.
- Time-stretch BAR mode: the bar count is picked on the device; the app fits the sample to the
  nearest bar count for playback here.
- Browser playback is close to the KO II but not identical. FX, time-stretch and
  exact envelope curves differ.
- Tested against a simulated KO II and real backup files, but not yet on a physical
  unit. Please try a spare slot first.

## Credits

The device protocol and project-format knowledge comes from public community
reverse-engineering, especially
[kmorrill/ep-series-sysex](https://github.com/kmorrill/ep-series-sysex) (MIT),
[phones24/ep133-export-to-daw](https://github.com/phones24/ep133-export-to-daw) and
[garrettjwilke/ep_133_sysex_thingy](https://github.com/garrettjwilke/ep_133_sysex_thingy).
No code was copied from them. Fonts: Space Grotesk and Share Tech Mono (SIL OFL).
Voice-to-notes uses [Spotify Basic Pitch](https://github.com/spotify/basic-pitch-ts) (Apache-2.0) and
TensorFlow.js (Apache-2.0); segment display font [DSEG](https://github.com/keshikan/DSEG) (SIL OFL).

## Contributing

Issues and pull requests are welcome — especially reports from testing on a real KO II
(firmware version, what you did, what happened). Please don't attach factory sample packs or TE backups.

## License

[MIT](LICENSE) © 2026 s1nka (Sinka48)
