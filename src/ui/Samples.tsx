import { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { assignSlotToPad, deleteDeviceSample, deleteLocalSample, DEVICE_MEMORY, renameSample, slotUsers, importAudioFiles, previewSlot, uploadSampleToDevice, isConnected, refreshDeviceSounds } from '../controller';
import { PAD_LABELS } from '../format/project';

// The KO II's own library folders, by slot range.
const CATS = [
  { label: 'all', from: 1, to: 999 },
  { label: 'kick', from: 1, to: 99 },
  { label: 'snare', from: 100, to: 199 },
  { label: 'cymb', from: 200, to: 299 },
  { label: 'perc', from: 300, to: 399 },
  { label: 'bass', from: 400, to: 499 },
  { label: 'melod', from: 500, to: 599 },
  { label: 'loop', from: 600, to: 699 },
  { label: 'user 1', from: 700, to: 799 },
  { label: 'user 2', from: 800, to: 899 },
  { label: 'sfx', from: 900, to: 999 },
];

export function Samples() {
  const { library, group, pad, device } = useStore();
  const [cat, setCat] = useState(0);
  const [onlyUsed, setOnlyUsed] = useState(true);
  const [sel, setSel] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const [q, setQ] = useState('');
  const [renaming, setRenaming] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const range = CATS[cat];
  const rows = useMemo(() => {
    const out: number[] = [];
    for (let s = range.from; s <= range.to; s++) {
      const e = library[s];
      if (onlyUsed && !e) continue;
      if (q && !(e?.name ?? '').includes(q.toLowerCase()) && !String(s).includes(q)) continue;
      out.push(s);
    }
    return out;
  }, [library, range, onlyUsed, q]);
  const all = Object.values(library);
  const onDev = all.filter((e) => e.onDevice);
  const devBytes = onDev.reduce((a, e) => a + (e.deviceSize ?? 0), 0);
  const padName = `${group.toUpperCase()}·${PAD_LABELS[pad] === 'E' ? 'ENTER' : PAD_LABELS[pad]}`;

  const onFiles = async (files: FileList | File[], at?: number) => {
    const list = [...files].filter((f) => !/\.p?pak$/i.test(f.name));
    if (list.length) await importAudioFiles(list, at ?? (range.from > 1 ? range.from : 700));
  };

  return (
    <div className="sheet"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setDrag(false); void onFiles(e.dataTransfer.files); } }}>
      <div className="toolbar">
        <button className="btn sm primary" onClick={() => fileRef.current?.click()}>+ import audio</button>
        <input ref={fileRef} type="file" accept="audio/*,.wav,.aif,.aiff,.mp3,.flac,.ogg" multiple hidden onChange={(e) => e.target.files && onFiles(e.target.files)} />
        {isConnected() && <button className="btn sm" onClick={() => refreshDeviceSounds()}>re-read KO II</button>}
        <label className="field"><input type="checkbox" checked={onlyUsed} onChange={(e) => setOnlyUsed(e.target.checked)} /> <span className="up" style={{ fontSize: 9 }}>hide empty slots</span></label>
        <input className="text" placeholder="search" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 120 }} />
        <div className="legend" style={{ marginLeft: 'auto' }}>
          <span><i className="dot dev" /> on KO II</span>
          <span><i className="dot cached" /> on KO II, cached</span>
          <span><i className="dot local" /> only here</span>
        </div>
      </div>
      <div className="toolbar" style={{ paddingTop: 6, paddingBottom: 6 }}>
        {device.status === 'on' ? (
          <span className="mem" title="KO II sample memory (64 MB)">
            <span className="mem-bar"><i style={{ width: `${Math.min(100, (devBytes / DEVICE_MEMORY) * 100)}%` }} /></span>
            <span className="muted">{onDev.length} sounds · {(devBytes / 1048576).toFixed(1)} MB used · {(Math.max(0, DEVICE_MEMORY - devBytes) / 1048576).toFixed(1)} MB free</span>
          </span>
        ) : <span className="muted">KO II not connected — showing the samples stored in this browser.</span>}
        <span className="muted" style={{ marginLeft: 'auto' }}>click = listen · drag onto a pad, or press “to pad” to assign to pad {padName}</span>
      </div>
      {drag && <div className="dropzone on" style={{ margin: 10 }}>drop audio files to import them into {range.label === 'all' ? 'the library' : range.label}</div>}
      <div className="libwrap">
        <div className="scroll">
          {rows.length === 0 && (
            <div className="empty-state">
              No samples here yet.<br />Import audio files, load a .pak backup in Projects, or connect your KO II.
            </div>
          )}
          {rows.map((slot) => {
            const e = library[slot];
            return (
              <div key={slot} className={`slot ${e ? '' : 'empty'} ${sel === slot ? 'sel' : ''}`}
                draggable={!!e}
                onDragStart={(ev) => ev.dataTransfer.setData('text/ko2-slot', String(slot))}
                onClick={() => { setSel(slot); if (e) void previewSlot(slot); }}
                onDragOver={(ev) => { if (!e && ev.dataTransfer.types.includes('Files')) ev.preventDefault(); }}
                onDrop={(ev) => { if (!e && ev.dataTransfer.files.length) { ev.preventDefault(); ev.stopPropagation(); setDrag(false); void onFiles(ev.dataTransfer.files, slot); } }}>
                <i className={`dot ${!e ? '' : e.localOnly ? 'local' : e.local ? 'cached' : 'dev'}`} style={!e ? { opacity: 0.25 } : undefined} />
                <span className="no">{String(slot).padStart(3, '0')}</span>
                {renaming === slot && e ? (
                  <input className="text nm-edit" autoFocus defaultValue={e.name} maxLength={20} onClick={(ev) => ev.stopPropagation()}
                    onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); if (ev.key === 'Escape') setRenaming(null); }}
                    onBlur={(ev) => { const v = ev.target.value.trim(); setRenaming(null); if (v && v !== e.name) void renameSample(slot, v); }} />
                ) : <span className="nm" onDoubleClick={(ev) => { ev.stopPropagation(); if (e) setRenaming(slot); }} title="double-click to rename">{e?.name ?? ''}</span>}
                <span className="mini-wave">{e?.peaks?.slice(0, 32).map((v, i) => <i key={i} style={{ height: `${Math.max(6, Math.sqrt(v) * 100)}%` }} />)}</span>
                <span className="acts" onClick={(ev) => ev.stopPropagation()}>
                  {e && <button className="btn sm" onClick={() => assignSlotToPad(slot)}>to pad {padName}</button>}
                  {e?.localOnly && isConnected() && <button className="btn sm" onClick={() => uploadSampleToDevice(slot)}>upload</button>}
                  {e && <button className="btn sm ghost" onClick={() => setRenaming(slot)} title="rename (on the KO II too, if it is there)">rename</button>}
                  {e?.onDevice && isConnected() && <button className="btn sm ghost" title="delete this sound from the KO II (a copy stays in this browser)" onClick={() => {
                    const used = slotUsers(slot);
                    if (confirm(`Delete slot ${slot} "${e.name}" from the KO II?${used.length ? `\n\nUsed by: ${used.slice(0, 8).join(', ')}${used.length > 8 ? '…' : ''}` : ''}\n\nProjects on the KO II that use it will play nothing on those pads. A copy stays in this browser.`)) void deleteDeviceSample(slot);
                  }}>delete from KO II</button>}
                  {e?.local && <button className="btn sm ghost" onClick={() => deleteLocalSample(slot)} title={e.onDevice ? 'remove the cached copy (stays on the KO II)' : 'delete from this browser'}>{e.onDevice ? 'uncache' : 'delete'}</button>}
                </span>
              </div>
            );
          })}
        </div>
        <div className="cats">
          {CATS.map((c, i) => (
            <button key={c.label} className={`cat ${i === cat ? 'on' : ''}`} onClick={() => setCat(i)}>{c.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
