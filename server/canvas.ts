import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config';
import { type GlBridge, glError } from './gl/bridge';

export interface NodeSet {
  category: string;
  rows: object[];
  /** Property shown as the node's name. */
  label: string;
}

export interface EdgeSet {
  relationship: string;
  /** Rows with `from` and `to` node ids. */
  rows: object[];
  sourceCategory: string;
  targetCategory: string;
}

/** How a step plays its time bar: see Canvas.play. */
export interface Playback {
  /** Time for the window to cross the data's span, as playTimeline takes it. */
  durationMs: number;
  /** Each pass starts this share of the span before the first date, so nothing is on screen at first. */
  lead: number;
  /** How long the last moment stays on screen before the next pass starts. */
  holdMs: number;
}

interface TimelineState {
  domain: { from: string; to: string } | null;
  range: { from: string; to: string } | null;
  playing: boolean;
}

/** How often a pass is checked on, to know when it has ended. */
const PASS_POLL_MS = 300;

const noPage = (data: unknown) => typeof data === 'object' && data !== null && (data as { detail?: string }).detail === 'no_browser_session';

/**
 * The one Kineviz GL canvas, driven through gl-mcp. Steps draw a fresh graph with `draw` and
 * then style, lay out and animate it with gl verbs through `run`.
 */
export class Canvas {
  private drawn = 0;
  /** Bumped whenever playback stops or the graph changes, so an earlier loop knows to end. */
  private playing = 0;

  constructor(private gl: GlBridge) {}

  /** Run a gl verb; a refusal becomes an error with gl-mcp's reason. */
  async run(name: string, args: Record<string, unknown> = {}) {
    // The page skips a layout it ran last on the same nodes with the same options, even when another
    // step was drawn in between: a step opened again would keep the force layout's tangle. The
    // options take no extra keys, so each draw moves the node gap by a hair nobody can see.
    const layout = args.layout as { name?: string; options?: Record<string, unknown> } | undefined;
    const gap = layout?.options?.nodeGap;
    if (layout && typeof gap === 'number') args = { ...args, layout: { ...layout, options: { ...layout.options, nodeGap: gap + (this.drawn % 1000) * 1e-6 } } };
    let result = await this.gl.call(name, args);
    // The canvas page may still be connecting, for example just after a reload: wait for it.
    for (let tries = 0; !result.ok && noPage(result.data) && tries < 40; tries++) {
      await new Promise((done) => setTimeout(done, 500));
      result = await this.gl.call(name, args);
    }
    if (!result.ok) throw new Error(`The canvas refused ${name}: ${glError(result)}`);
    return result.data as { data?: unknown } & Record<string, unknown>;
  }

  /**
   * Let gl-mcp forget the scene it keeps, without touching any page. gl-mcp sends that scene to a
   * page as soon as it connects, before the app draws its own step; a scene laid out in layers
   * arrives in the fresh engine at NaN and leaves its layout at NaN for good. The app draws the
   * open step again after every load anyway, so a page that connects is better off with nothing.
   */
  async forget() {
    const path = join(config.runtimeDir, 'empty.json');
    writeFileSync(path, JSON.stringify([{ id: 'empty' }]));
    const result = await this.gl.call('data_import', {
      sources: [{ path, name: 'empty', format: 'json' }],
      mode: 'replace',
      mapping: { nodes: [{ from: 'empty', id: 'id', category: 'Empty' }], edges: [] },
      apply: false,
    });
    if (!result.ok) console.warn(`The canvas scene was not reset: ${glError(result)}`);
  }

  /** Run a verb whose failure does not matter, such as clearing what may not be there. */
  async try(name: string, args: Record<string, unknown> = {}) {
    try {
      return await this.run(name, args);
    } catch {
      return undefined;
    }
  }

  /**
   * Play the time bar again and again, growing the graph from the start of the data to its end. The
   * engine's own loop starts over the moment the window reaches the last date, so whatever happens
   * last would never be seen, and its window starts on the first date, so the first things are on
   * screen from the start. Here each pass starts a little before the first date and is played once;
   * when it has ended, the whole graph stays on screen for a moment before the next pass. Playing
   * after a pause carries on from where the window stopped.
   */
  async play(opts: Playback) {
    const id = ++this.playing;
    const now = await this.timeline();
    if (id !== this.playing) return;
    if (ended(now)) await this.pass(id, opts);
    else await this.run('playTimeline', { action: 'play', mode: 'expand', durationMs: opts.durationMs, loop: false });
    this.watch(id, opts);
  }

  /** Stop playback where it is; play carries on from there. */
  async pause() {
    this.playing++;
    await this.try('playTimeline', { action: 'pause' });
  }

  private async timeline(): Promise<TimelineState> {
    return ((await this.run('describeTimeline', {})).data ?? {}) as TimelineState;
  }

  /** One pass, from a little before the first date. */
  private async pass(id: number, opts: Playback) {
    const now = await this.timeline();
    if (id !== this.playing || !now.domain) return;
    const from = Date.parse(now.domain.from);
    const start = new Date(from - (Date.parse(now.domain.to) - from) * opts.lead).toISOString();
    await this.run('setTimeline', { range: { from: start, to: start } });
    if (id !== this.playing) return;
    await this.run('playTimeline', { action: 'play', mode: 'expand', durationMs: opts.durationMs, loop: false });
  }

  /** Check on a pass until it ends, then hold the last moment and start the next. */
  private watch(id: number, opts: Playback) {
    const check = async () => {
      if (id !== this.playing) return;
      const now = await this.timeline().catch(() => undefined);
      if (id !== this.playing || !now) return;
      if (now.playing) return void setTimeout(check, PASS_POLL_MS);
      // Paused some other way: nothing more to do.
      if (!ended(now)) return;
      await new Promise((done) => setTimeout(done, opts.holdMs));
      if (id !== this.playing) return;
      await this.pass(id, opts).catch(() => undefined);
      setTimeout(check, PASS_POLL_MS);
    };
    setTimeout(check, PASS_POLL_MS);
  }

  /** Stop what the previous step left moving or drawn over the graph. */
  async reset() {
    this.playing++;
    await this.try('playTimeline', { action: 'stop' });
    await this.try('setTimeline', { range: null, cursor: null });
    await this.try('clearHighlight', {});
    await this.try('clearSelection', {});
    // Folded leaves outlive a new import; unfold them so the next graph starts whole.
    await this.try('expandCollections', {});
  }

  /** Replace the graph on the canvas. Node and edge properties are every column of their rows. */
  async draw(nodes: NodeSet[], edges: EdgeSet[] = []) {
    await this.reset();
    const run = ++this.drawn;
    const sources: { path: string; name: string; format: 'json' }[] = [];
    const file = (name: string, rows: unknown[]) => {
      const path = join(config.runtimeDir, `${run}-${name}.json`);
      writeFileSync(path, JSON.stringify(rows));
      sources.push({ path, name, format: 'json' });
    };
    const keys = (rows: object[], skip: string[]) => [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !skip.includes(k));
    const nodeMaps = nodes.map((n, i) => {
      file(`n${i}`, n.rows);
      return {
        from: `n${i}`,
        id: 'id',
        category: n.category,
        label: n.label,
        properties: { include: keys(n.rows, ['id']) },
      };
    });
    const edgeMaps = edges.map((e, i) => {
      file(`e${i}`, e.rows);
      return {
        from: `e${i}`,
        source: { column: 'from', category: e.sourceCategory },
        target: { column: 'to', category: e.targetCategory },
        relationship: e.relationship,
        properties: { include: keys(e.rows, ['from', 'to']) },
      };
    });
    await this.run('data_import', { sources, mode: 'replace', mapping: { nodes: nodeMaps, edges: edgeMaps } });
    // The layered layout pins the nodes it places, and pins outlive an import: free every node, so a
    // step drawn with the force layout does not keep the last step's positions.
    await this.try('unpinNodes', {});
    await this.try('disableMap', {});
  }
}

/** Whether the window has reached the last date, or there is no window: a new pass is due. */
function ended(t: TimelineState) {
  return !t.range || !t.domain || Date.parse(t.range.to) >= Date.parse(t.domain.to);
}
