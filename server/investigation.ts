import type { ChapterEstimate, ChapterInfo, ChapterView, SessionInfo, Theme } from '../shared/types';
import { Runner } from './bigquery';
import type { Canvas } from './canvas';
import type { Chapter, ChapterContext, ChapterState, QuerySpec } from './chapters/chapter';
import { CHAPTERS, chapterById } from './chapters';

export const chapterInfo = (c: Chapter): ChapterInfo => ({ id: c.id, title: c.title, question: c.question, features: c.features });

/**
 * The app's one session: the billing project, the open step, what each step's controls are set
 * to and the case log of what each step found. Canvas work runs one step at a time, so two clicks in a row
 * cannot interleave their gl calls.
 */
export class Investigation {
  private runner?: Runner;
  theme: Theme = 'light';
  private chapter?: Chapter;
  private view?: ChapterView;
  private states = new Map<string, ChapterState>();
  private queue: Promise<unknown> = Promise.resolve();
  private log: Record<string, string> = {};

  constructor(private canvas: Canvas) {}

  get projectId() {
    return this.runner?.projectId;
  }

  info(): SessionInfo {
    return {
      projectId: this.runner?.projectId,
      theme: this.theme,
      chapterId: this.chapter?.id,
      log: { ...this.log },
      billedBytes: this.runner?.scannedBytes ?? 0,
      queries: this.runner?.queries ?? 0,
      cacheHits: this.runner?.cacheHits ?? 0,
    };
  }

  current() {
    return this.view;
  }

  setProject(projectId: string) {
    if (!/^[a-z][a-z0-9-:.]{3,62}$/i.test(projectId)) throw new Error('That is not a Google Cloud project id.');
    if (projectId !== this.runner?.projectId) this.runner = new Runner(projectId);
  }

  /** The canvas page follows the theme on its own; the server only remembers it for reloads. */
  async setTheme(theme: Theme) {
    this.theme = theme;
  }

  /** What opening each chapter would bill now. Dry runs are free. */
  async estimates(): Promise<ChapterEstimate[]> {
    const runner = this.need();
    const priced = new Map<string, Promise<{ bytes: number; cached: boolean }>>();
    const price = (q: QuerySpec) => {
      const key = q.sql + JSON.stringify(q.params);
      if (!priced.has(key))
        priced.set(
          key,
          runner.estimate(q.sql, q.params).then((e) => (e.cached || !q.measuredBytes ? e : { bytes: Math.max(e.bytes, q.measuredBytes), cached: false })),
        );
      return priced.get(key)!;
    };
    return Promise.all(
      CHAPTERS.map(async (c) => {
        const parts = await Promise.all(c.queries().map(price));
        return { id: c.id, bytes: parts.reduce((t, p) => t + p.bytes, 0), cached: parts.every((p) => p.cached) };
      }),
    );
  }

  async open(id: string): Promise<ChapterView> {
    const chapter = chapterById(id);
    if (!chapter) throw new Error('There is no such chapter.');
    return this.serial(async () => {
      const runner = this.need();
      const state = this.stateOf(chapter);
      const before = runner.scannedBytes;
      this.chapter = chapter;
      const body = await chapter.open(this.context(), state);
      this.view = { id: chapter.id, title: chapter.title, ...body, billedBytes: runner.scannedBytes - before };
      this.record(chapter, body);
      return this.view;
    });
  }

  /** A control in the open chapter changed. */
  async control(control: string, value: string): Promise<ChapterView> {
    const chapter = this.chapter;
    const view = this.view;
    if (!chapter || !view) throw new Error('Open a chapter first.');
    if (!view.controls.some((c) => c.id === control)) throw new Error('That chapter has no such control.');
    const state = this.stateOf(chapter);
    state[control] = value;
    const body = await this.serial(() => chapter.act?.(this.context(), control, state, view) ?? Promise.resolve(undefined));
    if (!body) return this.open(chapter.id);
    this.view = { ...view, ...body, billedBytes: 0 };
    this.record(chapter, body);
    return this.view;
  }

  /** Write what the step found into the case log. */
  private record(chapter: Chapter, body: Parameters<NonNullable<Chapter['logLine']>>[0]) {
    const line = chapter.logLine?.(body);
    if (line) this.log[chapter.id] = line;
  }

  private stateOf(chapter: Chapter) {
    let state = this.states.get(chapter.id);
    if (!state) this.states.set(chapter.id, (state = { ...chapter.defaults }));
    return state;
  }

  private context(): ChapterContext {
    const runner = this.need();
    return {
      canvas: this.canvas,
      rows: async (q) => (await runner.run(q.sql, q.params)).rows,
    };
  }

  private need() {
    if (!this.runner) throw new Error('Choose a Google Cloud project to bill the queries to first.');
    return this.runner;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
