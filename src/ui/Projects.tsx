import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { db, Backup } from '../db';
import { backupWholeDevice, backups, download, exportPpak, importPak, loadProjectFromDevice, ensureProjectAudio } from '../controller';
import { newProject, GROUP_IDS, Project } from '../format/project';

export function Projects(props: { onSaveToDevice: (n?: number) => void }) {
  const { projects, project, device } = useStore();
  const [bk, setBk] = useState<Backup[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { void backups().then(setBk); }, [projects, device.status]);
  const connected = device.status === 'on';

  const open = (p: Project) => { useStore.getState().openProject(p); void ensureProjectAudio(); };
  const create = async () => {
    const p = newProject(`project ${projects.length + 1}`);
    await db.projects.put(p);
    useStore.setState({ projects: [p, ...projects] });
    open(p);
    useStore.setState({ view: 'sequencer' });
  };
  const dup = async (src: Project) => {
    const p: Project = { ...JSON.parse(JSON.stringify(src)), id: crypto.randomUUID(), name: `${src.name} copy`, updatedAt: Date.now() };
    await db.projects.put(p);
    useStore.setState({ projects: [p, ...projects] });
  };
  const del = async (p: Project) => {
    if (!confirm(`Delete "${p.name}" from this browser? (Nothing on the KO II is touched.)`)) return;
    await db.projects.del(p.id);
    const rest = projects.filter((x) => x.id !== p.id);
    useStore.setState({ projects: rest });
    if (p.id === project.id) open(rest[0] ?? newProject('untitled'));
  };
  const rename = (p: Project, name: string) => {
    if (p.id === project.id) useStore.getState().edit((x) => { x.name = name; }, { noUndo: true });
    else void db.projects.put({ ...p, name }).then(() => useStore.setState({ projects: projects.map((x) => (x.id === p.id ? { ...x, name } : x)) }));
  };

  return (
    <div className="sheet">
      <div className="toolbar">
        <button className="btn sm primary" onClick={create}>+ new project</button>
        <button className="btn sm" onClick={() => fileRef.current?.click()}>import .pak / .ppak backup</button>
        <input ref={fileRef} type="file" accept=".pak,.ppak" hidden onChange={(e) => e.target.files?.[0] && importPak(e.target.files[0])} />
        <button className="btn sm" onClick={() => exportPpak()}>export current as .ppak</button>
        <span className="muted" style={{ marginLeft: 'auto' }}>Projects are saved automatically in this browser.</span>
      </div>
      <div className="scroll">
        <div className="section-title">
          ko ii projects {connected ? '' : <span className="muted" style={{ textTransform: 'none', letterSpacing: '.02em' }}>— connect the KO II to load or save</span>}
        </div>
        <div className="backup-box">
          <button className="btn sm primary" disabled={!connected} onClick={() => backupWholeDevice()}>back up whole KO II</button>
          <span className="muted">all 9 projects + every sound in one .pak file. To restore, use “import .pak” above: projects and sounds come back into this browser, then “save here” puts a project back on the KO II (with its own backup first). Reading every sound takes a few minutes.</span>
        </div>
        <div className="slots9">
          {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
            <div className="slot9" key={n}>
              <b>{String(n).padStart(2, '0')}</b>
              <button className="btn sm" disabled={!connected} onClick={() => loadProjectFromDevice(n)}>load</button>
              <button className="btn sm primary" disabled={!connected} onClick={() => props.onSaveToDevice(n)}>save here</button>
            </div>
          ))}
        </div>

        <div className="section-title">in this browser</div>
        <div className="cards">
          {projects.map((p) => {
            const notes = GROUP_IDS.reduce((a, g) => a + Object.values(p.groups[g].patterns).reduce((b, pt) => b + pt.notes.length, 0), 0);
            return (
              <div className={`card ${p.id === project.id ? 'cur' : ''}`} key={p.id}>
                <h4>
                  <input className="text" defaultValue={p.name} onBlur={(e) => e.target.value.trim() && rename(p, e.target.value.trim())}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }} style={{ flex: 1, minWidth: 0 }} />
                </h4>
                <div className="meta">
                  {p.bpm} bpm · {p.scenes.length} scene{p.scenes.length > 1 ? 's' : ''} · {notes} notes<br />
                  {p.origin?.kind === 'device' ? `from KO II project ${p.origin.project}` : p.origin?.kind === 'pak' ? 'from backup file' : 'made here'} · {new Date(p.updatedAt).toLocaleString()}
                </div>
                <div className="row">
                  {p.id === project.id ? <span className="btn sm dark">open</span> : <button className="btn sm" onClick={() => open(p)}>open</button>}
                  <button className="btn sm ghost" onClick={() => dup(p)}>duplicate</button>
                  <button className="btn sm ghost" onClick={() => del(p)}>delete</button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="section-title">backups of ko ii projects</div>
        <p className="muted" style={{ padding: '6px 12px 0', margin: 0, lineHeight: 1.5 }}>
          Before anything is written to the KO II, the project it replaces is read and kept here. Download one as .ppak to restore it with the official EP Sample Tool.
        </p>
        <div className="cards">
          {bk.length === 0 && <span className="muted" style={{ padding: 4 }}>none yet</span>}
          {bk.slice(0, 40).map((b) => (
            <div className="card" key={b.id}>
              <h4>project {b.project}</h4>
              <div className="meta">{b.label}<br />{new Date(b.createdAt).toLocaleString()} · {(b.tar.length / 1024).toFixed(0)} KB</div>
              <div className="row">
                <button className="btn sm" onClick={async () => {
                  const { writePpak } = await import('../format/pak');
                  download(writePpak({ projectNumber: b.project, tar: b.tar, sounds: [] }), `ko2-backup-p${String(b.project).padStart(2, '0')}-${b.createdAt}.ppak`);
                }}>download .ppak</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
