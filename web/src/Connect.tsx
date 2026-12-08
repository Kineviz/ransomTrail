import { useEffect, useMemo, useState } from 'react';
import type { AuthStatus, Theme } from '../../shared/types';
import { get, post } from './api';
import type { Meta, Session } from './App';
import { ThemeToggle } from './ThemeToggle';

/** As printed on the ransom note. */
const ADDRESSES = ['12t9YDPgwueZ9NyMgw519p7AA8isjr6SMw', '13AM4VW2dhxYgXeQepoHkHSQuy6NgaEb94', '115p7UMMngoj1pMvkpHijcRdfJNXj6LrLn'];

/** Sign in with your own Google account, then pick the project the queries are billed to. */
export function Connect(props: { meta: Meta; onConnected: (s: Session) => void; theme: Theme; onTheme: (t: Theme) => void }) {
  const [auth, setAuth] = useState<AuthStatus>();
  const [checking, setChecking] = useState(false);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>();
  const [projectError, setProjectError] = useState<string>();
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string>();

  const check = async () => {
    setChecking(true);
    try {
      const a = await get<AuthStatus>('/auth');
      setAuth(a);
      if (a.signedIn) {
        setProjectError(undefined);
        get<{ id: string; name: string }[]>('/projects').then(
          (p) => {
            setProjects(p);
            setChosen((c) => c || (a.defaultProject && p.some((x) => x.id === a.defaultProject) ? a.defaultProject : (p[0]?.id ?? '')));
          },
          (e: Error) => setProjectError(e.message),
        );
      }
    } catch (e) {
      setAuth({ signedIn: false, error: (e as Error).message });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void check();
  }, []);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (projects ?? []).filter((p) => !q || p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
  }, [projects, filter]);

  const open = async () => {
    setOpening(true);
    setError(undefined);
    try {
      props.onConnected(await post<Session>('/session', { projectId: chosen }));
    } catch (e) {
      setError((e as Error).message);
      setOpening(false);
    }
  };

  return (
    <main className="connect">
      <section className="connect-intro">
        <div className="connect-top">
          <p className="wordmark">Ransom Trail</p>
          <ThemeToggle theme={props.theme} onTheme={props.onTheme} />
        </div>
        <h1>Follow the WannaCry ransom through the Bitcoin ledger</h1>
        <figure className="note">
          <figcaption>The ransom note asked for $300 worth of bitcoin, sent to one of three addresses:</figcaption>
          <ul>
            {ADDRESSES.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </figure>
        <p className="lede">
          In May 2017 ransomware locked computers around the world and demanded bitcoin. The ledger is public, so the money can be followed: who paid, when it
          moved, how it was split and mixed, and where it reached a business that knows its customers. Eight steps, the way an anti-money-laundering
          investigator would take them, drawn as live Kineviz GL graphs.
        </p>
        <p className="lede quiet">
          The ledger is a public BigQuery dataset. The app reads it with your own Google account and bills the queries to a project you choose. The first time,
          the two queries read about 36 GB, around 22 cents at on-demand prices, which BigQuery’s free monthly terabyte usually covers. Answers are kept on this
          computer, so every later visit is free.
        </p>

        <ol className="steps">
          <li>
            <h2>Sign in to Google</h2>
            {!auth || checking ? (
              <p className="quiet">Checking your Google sign-in…</p>
            ) : auth.signedIn ? (
              <p>
                Signed in{auth.account ? <> as <strong>{auth.account}</strong></> : null}.
              </p>
            ) : (
              <>
                <p>Run this in a terminal on this computer, sign in in the browser it opens, then check again.</p>
                <pre className="command">gcloud auth application-default login</pre>
                <button type="button" className="secondary" onClick={() => void check()}>
                  Check again
                </button>
              </>
            )}
          </li>
          <li aria-disabled={!auth?.signedIn}>
            <h2>Choose the project to bill</h2>
            {!auth?.signedIn ? (
              <p className="quiet">After you sign in, pick one of your Google Cloud projects with BigQuery turned on.</p>
            ) : projectError ? (
              <p role="alert">{projectError}</p>
            ) : !projects ? (
              <p className="quiet">Loading your projects…</p>
            ) : projects.length === 0 ? (
              <p>Your account has no projects that can run BigQuery jobs. Create one in the Google Cloud console, then check again.</p>
            ) : (
              <>
                {projects.length > 8 && (
                  <input className="search" type="search" placeholder="Find a project" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a project" />
                )}
                <div className="project-list" role="radiogroup" aria-label="Project">
                  {shown.map((p) => (
                    <label key={p.id} className={p.id === chosen ? 'project chosen' : 'project'}>
                      <input type="radio" name="project" value={p.id} checked={p.id === chosen} onChange={() => setChosen(p.id)} />
                      <span className="project-name">{p.name}</span>
                      {p.name !== p.id && <span className="project-id">{p.id}</span>}
                    </label>
                  ))}
                  {shown.length === 0 && <p className="quiet">No project matches “{filter}”.</p>}
                </div>
                <button type="button" className="primary" disabled={!chosen || opening} onClick={() => void open()}>
                  {opening ? 'Opening the case…' : 'Open the case'}
                </button>
                {error && <p role="alert">{error}</p>}
              </>
            )}
          </li>
        </ol>
      </section>

      <aside className="connect-plan" aria-label="Steps of the investigation">
        <ol>
          {props.meta.chapters.map((c, i) => (
            <li key={c.id}>
              <span className="step-no" aria-hidden="true">
                {i + 1}
              </span>
              <span>
                <strong>{c.title}</strong>
                <span className="quiet">{c.question}</span>
              </span>
            </li>
          ))}
        </ol>
      </aside>
    </main>
  );
}
