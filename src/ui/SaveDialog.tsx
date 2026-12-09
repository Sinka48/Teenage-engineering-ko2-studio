import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { planSave, saveToDevice } from '../controller';

export function SaveDialog(props: { initial?: number; onClose: () => void }) {
  const { project, device } = useStore();
  const [target, setTarget] = useState(props.initial ?? project.origin?.project ?? 9);
  const plan = useMemo(() => planSave(target), [target, project]);
  const replacingOther = !(project.origin?.kind === 'device' && project.origin.project === target);
  return (
    <div className="scrim" onClick={props.onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>save to ko ii</h2>
        <div className="body">
          <div className="field">
            <label>project slot on the KO II</label>
            <div className="seg">
              {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
                <button key={n} className={n === target ? 'on' : ''} onClick={() => setTarget(n)}>{n}</button>
              ))}
            </div>
          </div>
          <div>
            “{project.name}” will replace <b>project {target}</b> on your KO II{device.demo ? ' (demo device)' : ''}.
            {replacingOther && <> This project did not come from slot {target}, so whatever is in slot {target} now gets overwritten.</>}
          </div>
          <div className="note">
            Before writing, the current project {target} is read and kept as a backup (Projects → Backups). After writing, the KO II reads it back and
            it is compared byte by byte. Tempo and FX already set on the device for slot {target} are kept.
          </div>
          {plan.uploads.length > 0 && (
            <div>
              {plan.uploads.length} sample{plan.uploads.length > 1 ? 's are' : ' is'} only in this browser and will be uploaded first (existing KO II sounds are never overwritten):
              <ul>
                {plan.uploads.map((u) => <li key={u.from} className="mono">{u.name} → slot {String(u.to).padStart(3, '0')}{u.to !== u.from ? ` (slot ${u.from} is taken)` : ''}</li>)}
              </ul>
            </div>
          )}
          {plan.missing.length > 0 && (
            <div className="note">Pads using slot{plan.missing.length > 1 ? 's' : ''} {plan.missing.join(', ')} have no sound here or on the KO II. They will be silent.</div>
          )}
          {plan.warnings.map((w) => <div key={w} className="note">{w}</div>)}
          <div className="muted">Tip: the first time, save into an empty or unimportant slot (like 9) and check it on the device. Keep the KO II connected until this finishes.</div>
        </div>
        <div className="foot">
          <button className="btn ghost" onClick={props.onClose}>cancel</button>
          <button className="btn primary" onClick={() => { props.onClose(); void saveToDevice(plan); }}>write to project {target}</button>
        </div>
      </div>
    </div>
  );
}
