import { useCallback, useEffect, useState } from 'react';
import type { ChapterEstimate, Theme } from '../../shared/types';
import { costOf, formatBytes, get, post } from './api';
import type { Meta, Session } from './App';
import { Canvas } from './Canvas';
import { Panel } from './Panel';
import { ThemeToggle } from './ThemeToggle';

/** The investigation: the case log on the left, the canvas in the middle, the step on the right. */
export function Desk(props: { meta: Meta; session: Session; onSession: (s: Session) => void; theme: Theme; onTheme: (t: Theme) => void }) {
  const { meta, session, onSession } = props;
  const [chapterId, setChapterId] = useState(session.view?.id ?? session.chapterId ?? meta.chapters[0]!.id);
  const [busy, setBusy] = useState<string>();
  // Whether the work under way draws a new graph, rather than only starting or stopping motion.
  const [redrawing, setRedrawing] = useState(false);
  const [error, setError] = useState<string>();
  const [estimates, setEstimates] = useState<ChapterEstimate[]>();

  const refreshEstimates = useCallback(() => {
    get<ChapterEstimate[]>('/estimates').then(setEstimates, () => setEstimates(undefined));
  }, []);

  const run = async (label: string, work: () => Promise<Session>, redraw = true) => {
    setRedrawing(redraw);
    setBusy(label);
    setError(undefined);
    try {
      onSession(await work());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
      refreshEstimates();
    }
  };

  const open = (id: string) => {
    setChapterId(id);
    const est = estimates?.find((e) => e.id === id);
    const reading = est && !est.cached && est.bytes > 0 ? `Reading ${formatBytes(est.bytes)} of the ledger` : 'Drawing the step';
    void run(reading, () => post<Session>('/chapter', { id }));
  };

  useEffect(refreshEstimates, []);

  // Once the canvas is up, open the first step, or the open one again after a reload.
  const [started, setStarted] = useState(false);
  const canvasReady = () => {
    if (started) return;
    setStarted(true);
    open(chapterId);
  };

  const control = (id: string, value: string) => {
    // A player only starts or stops motion, and some choices only change what is lit: the canvas
    // stays in view for those. Any other choice draws the step again.
    const c = session.view?.controls.find((c) => c.id === id);
    const redraw = c?.kind === 'choice' && c.redraws !== false;
    void run('Updating the canvas', () => post<Session>('/chapter/control', { control: id, value }), redraw);
  };

  const index = meta.chapters.findIndex((c) => c.id === chapterId);
  const info = meta.chapters[index]!;
  const next = meta.chapters[index + 1];
  const logged = Object.keys(session.log).length;

  return (
    <div className="desk">
      <header className="topbar">
        <p className="wordmark">Ransom Trail</p>
        <p className="case-name">WannaCry ransom, May to August 2017</p>
        <div className="account">
          <p className="meter" title={`${session.queries} queries run, ${session.cacheHits} answered from this computer`}>
            Billed so far <strong>{formatBytes(session.billedBytes)}</strong> <span className="quiet">({session.billedBytes ? costOf(session.billedBytes) : 'nothing'})</span>
          </p>
          <button type="button" className="link" onClick={() => onSession({ ...session, projectId: undefined })} title="Bill the queries to another project">
            {session.projectId}
          </button>
          <ThemeToggle theme={props.theme} onTheme={props.onTheme} />
        </div>
      </header>

      <nav className="log" aria-label="Case log">
        <h2>
          Case log <span className="quiet">{logged ? `${logged} of ${meta.chapters.length} steps` : 'nothing yet'}</span>
        </h2>
        <ol>
          {meta.chapters.map((c, i) => {
            const est = estimates?.find((e) => e.id === c.id);
            const active = c.id === chapterId;
            const line = session.log[c.id];
            return (
              <li key={c.id} className={[active ? 'active' : '', line ? 'done' : ''].join(' ')}>
                <button type="button" onClick={() => open(c.id)} disabled={Boolean(busy)} aria-current={active ? 'step' : undefined}>
                  <span className="step-no" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="log-text">
                    <span className="log-title">{c.title}</span>
                    {line ? (
                      <span className="log-entry">{line}</span>
                    ) : (
                      <span className="log-cost">{!est ? ' ' : est.cached || est.bytes === 0 ? 'Answers on this computer' : `Reads ${formatBytes(est.bytes)}, ${costOf(est.bytes)}`}</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <Canvas fx={session.view?.fx} fxKey={session.view} busy={busy} redrawing={redrawing} onReady={canvasReady} onBroken={() => open(chapterId)} />

      <Panel info={info} number={index + 1} view={session.view} busy={Boolean(busy)} error={error} onControl={control} next={next && !busy ? { title: next.title, go: () => open(next.id) } : undefined} />
    </div>
  );
}
