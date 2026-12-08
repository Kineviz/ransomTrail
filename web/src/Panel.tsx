import type { ChapterInfo, ChapterView, Control, Evidence, LegendItem } from '../../shared/types';
import { formatBytes } from './api';
import { Bars } from './Bars';

/** A public block explorer, to check any transaction or address outside the app. */
const explorer = (e: Evidence) => `https://mempool.space/${e.kind === 'tx' ? 'tx' : 'address'}/${e.id}`;

/** The reading side of a step: what it found, what to look at, and what to change. */
export function Panel(props: {
  info: ChapterInfo;
  number: number;
  view?: ChapterView;
  busy: boolean;
  error?: string;
  onControl: (id: string, value: string) => void;
  next?: { title: string; go: () => void };
}) {
  const { info, view, busy } = props;
  const current = view?.id === info.id ? view : undefined;
  return (
    <aside className="panel" aria-labelledby="chapter-title" aria-busy={busy}>
      <header className="panel-head">
        <p className="chapter-number">Step {props.number}</p>
        <h1 id="chapter-title">{info.title}</h1>
        <p className="question">{info.question}</p>
      </header>

      {props.error && (
        <p className="error" role="alert">
          {props.error}
        </p>
      )}

      {!current ? (
        !props.error && <p className="quiet">{busy ? 'Reading the ledger and drawing the canvas…' : ''}</p>
      ) : (
        <>
          {current.controls.length > 0 && (
            <div className="controls">
              {current.controls.map((c) => (
                <ControlView key={c.id} control={c} disabled={busy} onChange={(v) => props.onControl(c.id, v)} />
              ))}
            </div>
          )}

          {current.finding && (
            <div className="finding" role="status">
              <p className="finding-label">Finding</p>
              <p>{current.finding}</p>
            </div>
          )}

          <div className="story">
            {current.story.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>

          {current.figures.length > 0 && (
            <dl className="figures">
              {current.figures.map((f) => (
                <div key={f.label}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {current.series && <Bars series={current.series} />}

          {current.legend.length > 0 && <Legend items={current.legend} />}

          {current.evidence && current.evidence.length > 0 && (
            <section className="evidence" aria-labelledby="evidence-title">
              <h2 id="evidence-title">Evidence</h2>
              <ul>
                {current.evidence.map((e) => (
                  <li key={e.id}>
                    <span className="evidence-label">{e.label}</span>
                    <a className="hash" href={explorer(e)} target="_blank" rel="noreferrer" title={`Look up ${e.id} on mempool.space`}>
                      {e.id.slice(0, 10)}…{e.id.slice(-6)}
                    </a>
                    <span className="evidence-note">{e.note}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {props.next && (
            <button type="button" className="next" onClick={props.next.go}>
              Next step: {props.next.title}
            </button>
          )}

          <footer className="panel-foot">
            <p>Kineviz GL in this step: {info.features.join(', ')}.</p>
            <p>{current.billedBytes > 0 ? `Opening it billed ${formatBytes(current.billedBytes)} to your project.` : 'Opening it billed nothing: every answer was already on this computer.'}</p>
          </footer>
        </>
      )}
    </aside>
  );
}

function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="legend" aria-label="Legend">
      {items.map((it) => (
        <li key={it.label}>
          <svg width="22" height="14" aria-hidden="true">
            {it.shape === 'line' ? (
              <line x1="2" x2="20" y1="7" y2="7" stroke={it.color} strokeWidth="3" strokeLinecap="round" />
            ) : it.shape === 'square' ? (
              <rect x="6.5" y="2.5" width="9" height="9" rx="1.5" fill={it.color} />
            ) : it.shape === 'hull' ? (
              <rect x="2" y="1.5" width="18" height="11" rx="5.5" fill={it.color} fillOpacity="0.15" stroke={it.color} strokeWidth="1.2" />
            ) : (
              <circle cx="11" cy="7" r="4.5" fill={it.color} />
            )}
          </svg>
          {it.label}
        </li>
      ))}
    </ul>
  );
}

function ControlView({ control, disabled, onChange }: { control: Control; disabled: boolean; onChange: (v: string) => void }) {
  if (control.kind === 'player') {
    return (
      <div className="control">
        <button type="button" className={control.playing ? 'player playing' : 'player'} disabled={disabled} onClick={() => onChange(control.playing ? 'paused' : 'playing')}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            {control.playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" /> : <path d="M4 2.5l9 5.5-9 5.5z" fill="currentColor" />}
          </svg>
          {control.playing ? 'Pause' : control.label}
        </button>
      </div>
    );
  }
  const segmented = control.options.length <= 3 && control.options.every((o) => o.label.length <= 16);
  return (
    <div className="control">
      {segmented ? (
        <fieldset className="segmented" disabled={disabled}>
          <legend>{control.label}</legend>
          <div>
            {control.options.map((o) => (
              <button key={o.value} type="button" aria-pressed={o.value === control.value} onClick={() => o.value !== control.value && onChange(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      ) : (
        <>
          <label htmlFor={`c-${control.id}`}>{control.label}</label>
          <select id={`c-${control.id}`} value={control.value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
            {control.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}
