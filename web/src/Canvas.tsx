import { useEffect, useMemo, useRef, useState } from 'react';
import type { Callout, CanvasFx } from '../../shared/types';
import { get } from './api';
import { Callouts, type CalloutsHandle } from './Callouts';
import { applyFx, type Arrangement, arrangeRoutes, cleanIfBroken, type Dimensions, frameCamera, type GlApi, graphKey, isBroken, layOutIn, routesKey, routesTo, settle, STAGE, STAGE_THEME, startClean } from './fx';
import { applyIcons, loadIcons } from './icons';
import { Routes, type RoutesHandle } from './Routes';
import { type NodeOnScreen, type ScreenBox, trailLayer } from './layers';

/** What the app reaches for inside the canvas page. */
type GlWindow = Window & { glApi?: GlApi };

const LAYER = 'ransom-trail';
/** How long the camera takes to glide to a new focus on a graph already in view. */
const GLIDE_MS = 700;
/** The light on routes to a node clicked: the same warm gold as step 7's routes. */
const ROUTE = '#FFD166';
const DIMENSIONS_KEY = 'ransom-trail-dimensions';
const savedDimensions = (): Dimensions => (localStorage.getItem(DIMENSIONS_KEY) === '3' ? 3 : 2);

/**
 * The Kineviz GL canvas page in a frame, always a dark stage. `fx` is the open step's light, motion
 * and cards. A new graph is never shown while the layout is still throwing it about: the stage
 * fades out while the step draws, waits for the layout to come to rest, frames it, and fades back
 * in with everything in place.
 */
export function Canvas(props: { fx?: CanvasFx; fxKey?: unknown; busy?: string; redrawing?: boolean; onReady?: () => void; onBroken?: () => void }) {
  const { busy, fx } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(0);
  const [replaced, setReplaced] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [live, setLive] = useState(false);
  const [inspect, setInspect] = useState<Callout>();
  /** The routes from the ransom wallets to the node clicked, lit in place of the step's own light. */
  const [clicked, setClicked] = useState<string[][]>([]);
  /** The graph on view, by its key, and the nodes the camera was framed on. */
  const shownGraph = useRef<{ graph: string; focus: string } | undefined>(undefined);
  const cards = useRef<CalloutsHandle>(null);
  const routeLines = useRef<RoutesHandle>(null);
  const retried = useRef(false);
  const icons = useRef<Promise<boolean>>(Promise.resolve(false));
  /** The step's routes as laid out in lanes, if it asked for that. */
  const arranged = useRef<Arrangement | undefined>(undefined);
  /** Flat or in space, as the person last chose; flat to begin with. */
  const [dims, setDims] = useState<Dimensions>(savedDimensions);
  const dimsRef = useRef(dims);
  dimsRef.current = dims;

  useEffect(() => {
    get<{ url: string }>('/canvas').then((r) => setUrl(r.url), (e: Error) => setFailure(e.message));
  }, []);

  const api = () => (frame.current?.contentWindow as GlWindow | null | undefined)?.glApi;
  const canvasEl = () => {
    const all = [...(frame.current?.contentDocument?.querySelectorAll('canvas') ?? [])];
    return all.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null;
  };

  // The canvas engine (window.glApi) appears a moment after the page loads; keep trying for a while.
  useEffect(() => {
    let tries = 0;
    const start = () => {
      const gl = api();
      if (!gl?.renderer?.setTheme) return false;
      gl.renderer.setTheme(STAGE_THEME);
      stage(frame.current?.contentDocument);
      startClean(gl);
      layOutIn(gl, dimsRef.current);
      stopAutoFit(canvasEl());
      const page = frame.current?.contentWindow?.location.href ?? location.href;
      icons.current = loadIcons(gl, page).catch((e: unknown) => {
        console.warn('The node icons did not load:', e);
        return false;
      });
      shownGraph.current = undefined;
      setReady(true);
      return true;
    };
    if (start()) return;
    const timer = setInterval(() => {
      if (start() || ++tries > 80) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [loaded, url]);

  // The page's own shader layer: scanner rings, and where the carded nodes are.
  const items = useMemo(() => {
    const list = [...(fx?.callouts ?? [])];
    if (inspect && !list.some((c) => c.id === inspect.id)) list.push(inspect);
    return list;
  }, [fx, inspect]);
  // The routes lit: those to the node clicked, or else the step's own.
  const routes = useMemo(() => (clicked.length ? { paths: clicked, color: ROUTE } : fx?.routes), [clicked, fx]);
  const track = useMemo(() => [...new Set([...items.map((c) => c.id), ...(routes?.paths.flat() ?? [])])], [items, routes]);
  const layerProps = {
    hud: fx?.hud ?? [],
    track,
    onFrame: (where: Map<string, NodeOnScreen>, bounds: () => ScreenBox | undefined) => {
      routeLines.current?.frame(where);
      // Routes laid out in lanes: everything else is faded, so cards keep clear of the lanes alone.
      const lanes = routes && 'arrange' in routes && routes.arrange ? routes.paths.flat() : undefined;
      cards.current?.frame(where, lanes ? () => boxOf(where, lanes) : bounds, Boolean(lanes));
    },
  };
  useEffect(() => {
    const gl = api();
    if (!ready || !gl?.layers) return;
    try {
      gl.layers.mount(LAYER, () => trailLayer(canvasEl), layerProps, { frame: true });
    } catch (e) {
      console.warn('The canvas layer did not start:', e);
    }
    return () => gl.layers.unmount(LAYER);
  }, [ready, loaded]);
  useEffect(() => {
    const gl = api();
    if (ready && gl?.layers?.has(LAYER)) gl.layers.update(LAYER, layerProps);
  }, [ready, track, fx]);

  // A click on a node opens a card for it; a click elsewhere closes it.
  useEffect(() => {
    const gl = api();
    if (!ready || !gl?.store?.subscribeSelectionChanged) return;
    return gl.store.subscribeSelectionChanged(() => {
      const card = selectedCard(gl);
      const routes = card ? routesTo(gl, card.id) : [];
      if (card && routes.length) {
        const hops = routes[0]!.filter((id) => id.startsWith('T:')).length;
        card.lines = [...card.lines.slice(0, 2), `${routes.length === 1 ? '1 route' : `${routes.length} routes`} from ransom, ${hops} ${hops === 1 ? 'transfer' : 'transfers'}`];
      }
      setInspect(card);
      setClicked(routes);
    });
  }, [ready, loaded]);

  // While a step draws, the stage fades out, unless it only starts or stops an animation.
  useEffect(() => {
    if (!busy) return;
    setLive(false);
    const engine = api();
    if (engine) layOutIn(engine, dimsRef.current);
    if (!props.redrawing) return;
    setHidden(true);
    // A new graph comes in: routes laid out on the old one have nothing to go back to.
    arranged.current = undefined;
    // A graph gl-mcp replayed after the page started may be at NaN; empty it before the step draws.
    const gl = api();
    if (gl) cleanIfBroken(gl);
  }, [busy]);

  // Once drawn: light and motion, then, for a new graph, wait for it to settle and frame it.
  useEffect(() => {
    const gl = api();
    if (!ready || busy || !gl) return;
    let cancelled = false;
    setInspect(undefined);
    setClicked([]);
    /** Lay out the step's routes in lanes, putting the last step's back first. */
    const rearrange = async (ms: number) => {
      const want = fx?.routes?.arrange ? fx.routes.paths : undefined;
      const key = want ? routesKey(want) : '';
      if ((arranged.current?.key ?? '') === key) return;
      const old = arranged.current;
      arranged.current = undefined;
      if (old) await old.restore(ms);
      if (want && !cancelled) arranged.current = await arrangeRoutes(gl, want, ms);
      // Cards placed while the nodes were on the move: place them again where the nodes settled.
      cards.current?.replace();
    };
    void (async () => {
      const focus = (fx?.focus ?? []).join(',');
      const shown = shownGraph.current;
      // A graph changed in place (another chain lit, payers folded): it stays in view, and the
      // camera glides to a new focus.
      if (!props.redrawing && shown) {
        const graph = graphKey(gl);
        shownGraph.current = { graph, focus };
        setHidden(false);
        // Another set of routes on the same graph: they move into lanes in view.
        await rearrange(GLIDE_MS);
        if (cancelled) return;
        if (graph !== shown.graph) {
          // Nodes merged, folded or back: the engine moves them in view; once they are at rest,
          // the camera glides to take in the graph as it now is.
          // Cards wait for the nodes to come to rest, so they are placed where the nodes end up.
          if (await icons.current) applyIcons(gl);
          await settle(gl, () => cancelled);
          if (cancelled) return;
          await frameCamera(gl, fx, GLIDE_MS, dimsRef.current);
          if (cancelled) return;
          setLive(true);
          return;
        }
        if (shown.focus !== focus) {
          await frameCamera(gl, fx, GLIDE_MS, dimsRef.current);
          if (cancelled) return;
        }
        setLive(true);
        return;
      }
      // A new graph, or the same graph opened by another step: wait for it to settle and frame it.
      if (!shown || shown.graph !== graphKey(gl) || shown.focus !== focus) {
        setHidden(true);
        if (await icons.current) applyIcons(gl);
        await settle(gl, () => cancelled);
        if (cancelled) return;
        // Drawn onto a canvas left at NaN: empty it and draw the step once more.
        if (isBroken(gl)) {
          cleanIfBroken(gl);
          shownGraph.current = undefined;
          // Give the emptied engine a moment: a layout still running on the old nodes would
          // otherwise carry the NaN into the new ones.
          await new Promise((done) => setTimeout(done, 500));
          if (cancelled) return;
          if (!retried.current && props.onBroken) {
            retried.current = true;
            props.onBroken();
            return;
          }
        }
        retried.current = false;
        await rearrange(0);
        await frameCamera(gl, fx, 0, dimsRef.current);
        await new Promise((done) => setTimeout(done, 80));
        if (cancelled) return;
        shownGraph.current = { graph: graphKey(gl), focus };
      }
      await rearrange(0);
      if (cancelled) return;
      setHidden(false);
      setLive(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, busy, props.fxKey]);

  // The step's light and motion; while a node is clicked that money reached, its routes instead,
  // with the rest of the graph faded back.
  const routeKey = clicked.map((r) => r.join('>')).join('|');
  useEffect(() => {
    const gl = api();
    if (!ready || busy || !gl) return;
    const lit: CanvasFx | undefined = clicked.length ? { ...fx, flow: undefined, path: undefined, routes: { paths: clicked, color: ROUTE } } : fx;
    let stop = () => {};
    try {
      stop = applyFx(gl, lit);
    } catch (e) {
      console.warn('Canvas effects did not start:', e);
    }
    return () => stop();
  }, [ready, busy, props.fxKey, routeKey]);

  useEffect(() => {
    if (ready) props.onReady?.();
  }, [ready]);

  // Flat or in space: the graph unfolds in view, then the camera takes it in again. Steps laid out
  // in columns keep their columns; their nodes are pinned in place.
  const [turning, setTurning] = useState(false);
  const pickDimensions = async (next: Dimensions) => {
    const gl = api();
    if (next === dims) return;
    setDims(next);
    dimsRef.current = next;
    localStorage.setItem(DIMENSIONS_KEY, String(next));
    if (!gl || !ready) return;
    if (!layOutIn(gl, next)) return;
    setTurning(true);
    setLive(false);
    try {
      await settle(gl, () => false);
      await frameCamera(gl, fx, GLIDE_MS, next);
    } finally {
      setTurning(false);
      setLive(true);
    }
  };

  // Only one page can show the canvas; when another tab takes it, say so.
  // While the time bar filters the graph, say which days are on screen: without it, playback is
  // only nodes appearing, with nothing to tell how far in time it has come.
  const [clock, setClock] = useState<{ text: string; state: 'Playing' | 'Paused' | 'End' } | undefined>(undefined);
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => {
      const t = api()?.timeline;
      const range = t?.getRange();
      const end = t?.getDomain()?.[1];
      const state: 'Playing' | 'Paused' | 'End' = t?.isPlaying() ? 'Playing' : range && end !== undefined && range[1] >= end ? 'End' : 'Paused';
      const next = t && range ? { text: timeWindow(range, t.getSource()?.granularity), state } : undefined;
      setClock((was) => (was?.text === next?.text && was?.state === next?.state ? was : next));
    }, 150);
    return () => clearInterval(timer);
  }, [ready]);

  useEffect(() => {
    const timer = setInterval(() => {
      // textContent, not innerText: the status line is hidden, but its words still say what happened.
      const text = frame.current?.contentDocument?.querySelector('.status')?.textContent ?? '';
      setReplaced(/no longer valid|Another page is already connected/.test(text));
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section className="canvas" aria-label="Graph canvas">
      {url && (
        <iframe
          ref={frame}
          src={url}
          title="Kineviz GL canvas"
          onLoad={() => setLoaded((n) => n + 1)}
          className={ready && !hidden ? 'shown' : undefined}
        />
      )}
      <Routes ref={routeLines} paths={routes?.paths ?? []} color={routes?.color ?? ROUTE} live={live && !hidden} />
      <Callouts ref={cards} items={items} live={live && !hidden} />
      {ready && !failure && !hidden && clock && (
        <div className={clock.state === 'Playing' ? 'canvas-clock playing' : 'canvas-clock'} role="status">
          <span className="canvas-clock-label">{clock.state}</span>
          {clock.text}
        </div>
      )}
      {ready && !failure && (
        <div className="canvas-dims" role="group" aria-label="Lay out the graph">
          {([2, 3] as const).map((d) => (
            <button key={d} type="button" aria-pressed={dims === d} disabled={turning || Boolean(busy)} onClick={() => void pickDimensions(d)} title={d === 2 ? 'Lay the graph out flat' : 'Lay the graph out in space; right-drag to turn it'}>
              {d}D
            </button>
          ))}
        </div>
      )}
      {failure && (
        <div className="canvas-cover" role="alert">
          The graph canvas did not start: {failure}
        </div>
      )}
      {!failure && !ready && (
        <div className="canvas-cover">
          <span className="spinner" aria-hidden="true" />
          Starting the canvas
        </div>
      )}
      {replaced && (
        <div className="canvas-cover" role="alert">
          Ransom Trail is open in another tab, which now has the canvas. Reload this tab to take it back.
        </div>
      )}
      {(busy || (ready && hidden)) && !failure && (
        <div className="canvas-busy" role="status">
          <span className="spinner" aria-hidden="true" />
          {busy ?? 'Laying out the graph'}
        </div>
      )}
    </section>
  );
}

/**
 * The canvas page shows a connection badge meant for gl-mcp's own use (the app has its own status),
 * and the page around the canvas takes the stage color.
 */
const STAGE_CSS = `.status { display: none !important; } html, body { background: ${STAGE} !important; }`;

function stage(doc: Document | null | undefined) {
  if (!doc || doc.getElementById('trail-style')) return;
  const style = doc.createElement('style');
  style.id = 'trail-style';
  style.textContent = STAGE_CSS;
  doc.head.append(style);
}

/**
 * The engine keeps refitting the camera to the whole graph every frame until the person first
 * scrolls or touches the canvas. That would undo the page's own framing, such as a step's close-up
 * on a chain, and drift the view as the layout eases. A wheel event of no distance ends it, as a
 * person's first scroll would, without moving the camera.
 */
function stopAutoFit(canvas: HTMLCanvasElement | null) {
  const target = canvas?.parentElement;
  const View = target?.ownerDocument.defaultView as (Window & typeof globalThis) | null | undefined;
  if (target && View) target.dispatchEvent(new View.WheelEvent('wheel', { deltaY: 0, bubbles: true }));
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? NaN));
const btc = (v: number) => `${v.toLocaleString('en-US', { maximumFractionDigits: v < 1 ? 4 : 2 })} BTC`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A card for the one node selected, from the properties the steps give their nodes. */
function selectedCard(gl: GlApi): Callout | undefined {
  const selected = gl.store.nodeState?.selected;
  if (!selected) return undefined;
  const picked = gl.nodes.getAll().filter((n) => (selected[gl.store.index.getNodeIndex(n.id) ?? -1] ?? 0) > 0);
  if (picked.length !== 1) return undefined;
  const { id, properties: p } = picked[0]!;
  const role = typeof p.role === 'string' ? p.role : typeof p.kind === 'string' ? p.kind : '';
  const hop = num(p.hop);
  const lines: string[] = [];
  if (role) lines.push(hop > 0 ? `${role}, hop ${hop}` : role);
  const ransom = num(p.ransom_btc);
  const share = num(p.share);
  if (ransom > 0) lines.push(`${btc(ransom)} of ransom${share > 0 && share < 1 ? `, ${Math.round(share * 100)}% of it` : ''}`);
  else if (num(p.btc) > 0) lines.push(btc(num(p.btc)));
  if (num(p.n_in) > 0) lines.push(`${num(p.n_in)} in, ${num(p.n_out)} out`);
  if (typeof p.ts === 'string' && p.ts.length >= 10) {
    const d = new Date(p.ts);
    if (!Number.isNaN(d.getTime())) lines.push(`${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${p.ts.slice(11, 16)} UTC`);
  }
  const name = typeof p.name === 'string' && p.name ? p.name : id;
  const tone: Callout['tone'] = /ransom|cash-out/i.test(role) ? 'ransom' : /service/i.test(role) ? 'service' : /other money/i.test(role) ? 'money' : 'plain';
  return { id, title: name, lines: lines.slice(0, 3), tone };
}

/** Where some tracked nodes are on screen, rims included. */
function boxOf(where: Map<string, NodeOnScreen>, ids: string[]): ScreenBox | undefined {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const id of ids) {
    const at = where.get(id);
    if (!at?.visible) continue;
    box.left = Math.min(box.left, at.x - at.r);
    box.right = Math.max(box.right, at.x + at.r);
    box.top = Math.min(box.top, at.y - at.r);
    box.bottom = Math.max(box.bottom, at.y + at.r);
  }
  return Number.isFinite(box.left) ? box : undefined;
}

/** The time window shown, as people read it: days, or to the minute for a finer time bar (UTC). */
function timeWindow([from, to]: [number, number], granularity = 'day'): string {
  const fine = granularity === 'hour' || granularity === 'minute';
  const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const clockTime = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  if (fine) return day(from) === day(to) ? `${day(from)}, ${clockTime(from)} to ${clockTime(to)} UTC` : `${day(from)} ${clockTime(from)} to ${day(to)} ${clockTime(to)} UTC`;
  return day(from) === day(to) ? day(from) : `${day(from)} to ${day(to)}`;
}
