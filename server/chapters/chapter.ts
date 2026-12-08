import type { ChapterInfo, ChapterView } from '../../shared/types';
import type { Params, Row } from '../bigquery';
import type { Canvas } from '../canvas';

/** One query a chapter reads, with its parameters. */
export interface QuerySpec {
  sql: string;
  params: Params;
  /**
   * What the query bills, as measured, for scripts: BigQuery prices a multi-statement script at
   * 0 bytes in a dry run, so the app shows this figure instead.
   */
  measuredBytes?: number;
}

export interface ChapterContext {
  canvas: Canvas;
  /** Run a query, or read its answer from the cache. */
  rows(spec: QuerySpec): Promise<Row[]>;
}

/** The chapter's own choices, such as how many hops to follow, keyed by control id. */
export type ChapterState = Record<string, string>;

export type ChapterBody = Omit<ChapterView, 'id' | 'title' | 'billedBytes'>;

export interface Chapter extends ChapterInfo {
  /** Every query the chapter reads, so the app can price it before it opens. */
  queries(): QuerySpec[];
  /** Choices the chapter starts with. */
  defaults: ChapterState;
  /** Draw the chapter on the canvas and say what it shows. */
  open(ctx: ChapterContext, state: ChapterState): Promise<ChapterBody>;
  /** The line this step adds to the case log once it has been opened. */
  logLine?: (body: ChapterBody) => string | undefined;
  /**
   * Answer a change to a control without drawing again, such as playing the timeline. Returns
   * the new body, or undefined when the chapter must be opened again with the new state.
   */
  act?(ctx: ChapterContext, control: string, state: ChapterState, view: ChapterBody): Promise<ChapterBody | undefined>;
}
