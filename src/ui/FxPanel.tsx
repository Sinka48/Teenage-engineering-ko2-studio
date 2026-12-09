// FX and faders: the master effect (FX), the output compressor and sidechain
// (SHIFT+FX), and each group's fader (FADER + pad). Same settings the KO II
// stores in its project; nothing here goes beyond what the device can do.
import { FADER_PARAMS, FX_KNOBS, FX_TYPES, GROUP_IDS, PAD_LABELS } from '../format/project';
import { actions, useStore } from '../store';
import { Knob, Seg } from './controls';
import { FADER_LEGENDS, faderShown } from './Faceplate';

export function FxPanel() {
  const s = useStore();
  const { project } = s;
  const fx = project.fx;

  return (
    <div className="sheet">
      <div className="scroll fxwrap">
        <section className="fxsec">
          <h4>group faders <small>FADER + pad picks the parameter · RECORD while playing records fader moves</small></h4>
          <div className="faders4">
            {GROUP_IDS.map((g) => {
              const param = project.faders.assign[g];
              const base = project.faders.base[g][param];
              const shown = faderShown(param, base);
              const pt = project.scenes[Math.min(s.scene, project.scenes.length - 1)].patterns[GROUP_IDS.indexOf(g)];
              const moves = project.groups[g].patterns[pt]?.auto.length ?? 0;
              return (
                <div className={`fgroup ${s.group === g ? 'sel' : ''}`} key={g} onClick={() => useStore.setState({ group: g })}>
                  <div className="fg-head"><b>{g.toUpperCase()}</b><span>{FADER_PARAMS[param]}</span></div>
                  <div className="fg-pads">
                    {PAD_LABELS.map((_, i) => (
                      <button key={i} className={i === param ? 'on' : ''} onClick={(e) => { e.stopPropagation(); actions.setFaderAssign(g, i); }}>{FADER_LEGENDS[i]}</button>
                    ))}
                  </div>
                  <div className="fg-row">
                    <Knob value={Math.round(shown * 100)} min={0} max={100} variant="black" size={34} showValue
                      onChange={(v, f) => actions.setFaderBase(g, param, v / 100, !f)} title="fader position" />
                    <div className="fg-info">
                      <span>{base < 0 ? 'untouched' : `position ${Math.round(base * 100)}`}</span>
                      <span>{moves} move{moves === 1 ? '' : 's'} in {g.toUpperCase()}{String(pt).padStart(2, '0')}</span>
                      <button className="btn sm ghost" onClick={(e) => {
                        e.stopPropagation();
                        s.edit((p) => { p.faders.base[g] = Array(12).fill(-1); const q = p.groups[g].patterns[pt]; if (q) q.auto = []; });
                      }}>reset</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {!fx ? (
          <section className="fxsec">
            <h4>master fx</h4>
            <p className="muted" style={{ maxWidth: 520, lineHeight: 1.5 }}>
              The KO II keeps the master effect, output compressor and sidechain inside each project. This project
              hasn't come from a KO II yet, so there are no FX settings to edit. Load a project from your KO II
              (Projects → load), or import a .ppak backup, and they show up here. A blank project from the device works fine.
            </p>
          </section>
        ) : (
          <>
            <section className="fxsec">
              <h4>master fx <small>FX · − / + picks the effect · fader “→fx” sets each group's send</small></h4>
              <Seg value={fx.type} options={FX_TYPES.map((t, i) => ({ v: i, label: t }))} onChange={(v) => actions.setFx({ type: v })} />
              {fx.type > 0 && (
                <div className="fx-knobs">
                  <Knob label={`x · ${FX_KNOBS[fx.type][0]}`} value={Math.round(fx.x[fx.type - 1] * 100)} min={0} max={100} variant="orange" size={46} showValue
                    onChange={(v, f) => { const x = [...fx.x]; x[fx.type - 1] = v / 100; actions.setFx({ x }, !f); }} />
                  <Knob label={`y · ${FX_KNOBS[fx.type][1]}`} value={Math.round(fx.y[fx.type - 1] * 100)} min={0} max={100} variant="black" size={46} showValue
                    onChange={(v, f) => { const y = [...fx.y]; y[fx.type - 1] = v / 100; actions.setFx({ y }, !f); }} />
                  <p className="muted">Only groups whose “→fx” fader is up are sent to the effect.</p>
                </div>
              )}
            </section>

            <section className="fxsec">
              <h4>output <small>SHIFT + FX</small></h4>
              <div className="fx-knobs">
                <Knob label="x · drive" value={Math.round(fx.outDrive * 100)} min={0} max={100} variant="orange" size={46} showValue onChange={(v, f) => actions.setFx({ outDrive: v / 100 }, !f)} />
                <Knob label="y · speed" value={Math.round(fx.outSpeed * 100)} min={0} max={100} variant="black" size={46} showValue onChange={(v, f) => actions.setFx({ outSpeed: v / 100 }, !f)} />
              </div>
            </section>

            <section className="fxsec">
              <h4>sidechain <small>SHIFT + FX, then + · pads = sources · SHIFT + group = destination</small></h4>
              {!fx.sc ? <p className="muted">This project was made on older KO II firmware without sidechain settings.</p> : (
                <>
                  <div className="fx-knobs">
                    <Knob label="x · length" value={Math.round(fx.sc.length * 100)} min={0} max={100} variant="orange" size={46} showValue onChange={(v, f) => actions.setFx({ sc: { ...fx.sc!, length: v / 100 } }, !f)} />
                    <Knob label="y · shape" value={Math.round(fx.sc.shape * 100)} min={0} max={100} variant="black" size={46} showValue onChange={(v, f) => actions.setFx({ sc: { ...fx.sc!, shape: v / 100 } }, !f)} />
                  </div>
                  <table className="sc-grid">
                    <thead><tr><th>group</th><th>ducked</th>{PAD_LABELS.map((l) => <th key={l}>{l === 'E' ? '⏎' : l}</th>)}</tr></thead>
                    <tbody>
                      {GROUP_IDS.map((g, gi) => {
                        const r = fx.sc!.route[gi];
                        const toggle = (bit: number) => { const route = [...fx.sc!.route]; route[gi] ^= bit; actions.setFx({ sc: { ...fx.sc!, route } }); };
                        return (
                          <tr key={g}>
                            <td><b>{g.toUpperCase()}</b></td>
                            <td><button className={`chk dest ${r & 0x8000 ? 'on' : ''}`} onClick={() => toggle(0x8000)} title="this group gets ducked" /></td>
                            {PAD_LABELS.map((_, i) => (
                              <td key={i}><button className={`chk ${r & (1 << i) ? 'on' : ''}`} onClick={() => toggle(1 << i)} title={`pad ${g.toUpperCase()}${i + 1} triggers the duck`} /></td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
