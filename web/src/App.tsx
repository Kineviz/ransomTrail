import { useEffect, useState } from 'react';
import type { ChapterInfo, ChapterView, SessionInfo, Theme } from '../../shared/types';
import { get, post } from './api';
import { Desk } from './Desk';
import { Connect } from './Connect';
import { applyTheme, initialTheme } from './theme';

export interface Meta {
  chapters: ChapterInfo[];
}

export type Session = SessionInfo & { view?: ChapterView };

export function App() {
  const [meta, setMeta] = useState<Meta>();
  const [session, setSession] = useState<Session>();
  const [failure, setFailure] = useState<string>();
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    Promise.all([get<Meta>('/meta'), get<Session>('/session')]).then(
      ([m, s]) => {
        setMeta(m);
        setSession(s);
      },
      (e: Error) => setFailure(e.message),
    );
  }, []);

  useEffect(() => {
    applyTheme(theme);
    post('/session', { theme }).catch(() => {});
  }, [theme]);

  if (failure) {
    return (
      <main className="boot">
        <p role="alert">The Ransom Trail server did not answer: {failure} Start it with npm start, then reload.</p>
      </main>
    );
  }
  if (!meta || !session) return <main className="boot" aria-busy="true" />;
  if (!session.projectId) return <Connect meta={meta} onConnected={setSession} theme={theme} onTheme={setTheme} />;
  return <Desk meta={meta} session={session} onSession={setSession} theme={theme} onTheme={setTheme} />;
}
