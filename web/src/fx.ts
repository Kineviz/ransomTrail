import type { CanvasFx } from '../../shared/types';

type Props = Record<string, unknown>;

/** The parts of the canvas engine (window.glApi in the canvas page) the app uses directly. */
export interface GlApi {
  nodes: {
    getAll(): { id: string; category?: string; properties: Props }[];
    clear(): void;
    pin(ids: string[]): Promise<void> | void;
    unpin(ids: string[]): Promise<void> | void;
  };
  edges: { getAll(): { id: string; source?: string; target?: string; sourceId?: string; targetId?: string; properties: Props }[] };
  layout: {
    getPosition(id: string): { x: number | null; y: number | null; z?: number | null } | null;
    setPositions(positions: { id: string; x: number; y: number; z: number }[]): void;
  };
  /** Lay the graph out in a plane or in space; the engine switches its force layout and its view. */
  setDimensions?(dimensions: 2 | 3): void;
  camera: {
    resetRotation?(): void;
    /** The engine's mouse control: a right drag turns the graph. Not part of the documented API. */
    interaction?: { graphControl?: { setEnableRotate(enabled: boolean): void } };
    getViewState(): { position: (number | null)[] };
    flyToNodes(ids: string[], options: { duration: number; scale?: number }): Promise<void>;
    flyToAll(options: { duration: number; scale?: number }): Promise<void>;
    setViewState(view: { position: number[]; cameraZ: number; rotation: { x: number; y: number; z: number } }): void;
  };
  renderer: { setTheme(theme: 'light' | 'dark' | 'midnight'): void };
  timeline?: {
    getSource(): { granularity?: string } | null;
    /** The window shown, in milliseconds since 1970, or null when the whole span is. */
    getRange(): [number, number] | null;
    /** The first and last dates in the data. */
    getDomain(): [number, number] | null;
    isPlaying(): boolean;
  };
  style: {
    setNodeHalo(ids: string[], strength: number): void;
    clearNodeHalo(ids?: string[]): void;
    setEdgeTubeGlow(ids: string[], strength: number): void;
    clearEdgeTubeGlow(ids?: string[]): void;
    setEdgeArrowVisible(visible: boolean): void;
    setCaptionScale(scale: number): void;
  };
  animations: {
    edgeFlow(ids: string[], options: object): string;
    nodeRipple(ids: string[], options: object): string;
    nodeBreathe(ids: string[], options: object): string;
    stopAll(type?: string): void;
  };
  emphasis: {
    pathHighlight(ids: string[], options: object): string;
    focusContext(ids: string[], options: { contextOpacity?: number; contextEdgeOpacity?: number; focusScale?: number; duration?: number }): string;
    stopAll(type?: string): void;
  };
  layers: { mount(name: string, factory: () => object, props: object, options?: { frame?: boolean }): void; update(name: string, props: object): void; unmount(name: string): void; has(name: string): boolean };
  /** The engine's store: positions, node state and selection. Not part of the documented API. */
  store: {
    nodeCount: number;
    _structureEpoch?: number;
    positionProvider?: { getPositions?(): Float32Array | null; layoutController?: ForceController };
    index: { getNodeIndex(id: string): number | undefined };
    nodeState?: { selected?: ArrayLike<number> };
    subscribeSelectionChanged?(listener: () => void): () => void;
    getPinnedNodeIds?(): string[];
    setPositions?(positions: Map<string, [number, number, number]>): void;
  };
}

/** The engine's force layout, which runs in a worker. Not part of the documented API. */
interface ForceController {
  dim: number;
  params: { repulsion: number; gravity: number; linkStrength: number; alpha: number; alphaDecay: number };
  post(message: { type: 'params'; params: ForceController['params'] }): void;
  transitionDimensions(dimensions: number): void;
  pinNodes(nodes: { id: string; position: { x: number; y: number; z: number }; pinned: boolean }[]): void;
}

export type Dimensions = 2 | 3;

/**
 * The force layout's pulls, against the engine's defaults (all 1). It has no collision, so in a
 * large trail nodes would otherwise sit on each other: nodes push apart half as hard again, and
 * the pull to the middle and along each link is weaker, so linked nodes and the trail's branches
 * leave room between them. Looser still spreads the graph further and so draws every node smaller
 * once it is fit to the canvas. In a trail of 2,000 nodes, under one in ten has another within
 * one and a half node widths, against a third with the push alone.
 */
const FORCE = { repulsion: 1.5, gravity: 0.5, linkStrength: 0.3 };

/**
 * Lay the force layout out flat or in space. The engine starts in 3D, where nodes at different
 * depths are drawn over each other: flat, a trail of 2,000 nodes goes from over half its nodes
 * touching another to under one in ten. The engine's own setDimensions may believe it is already
 * flat when its layout is not, so the layout is told directly too. Does nothing when already so.
 */
export function layOutIn(api: GlApi, dimensions: Dimensions) {
  const force = api.store.positionProvider?.layoutController;
  if (force && Object.entries(FORCE).some(([k, v]) => force.params[k as keyof typeof FORCE] !== v)) {
    force.params = { ...force.params, ...FORCE };
    force.post({ type: 'params', params: force.params });
  }
  // A flat graph is not turned: a right drag would only tilt it out of true.
  api.camera.interaction?.graphControl?.setEnableRotate(dimensions === 3);
  if (force?.dim === dimensions) return false;
  // The engine starts its layout over on the change and moves even pinned nodes: a step laid out in
  // columns would lose them. Pinned nodes go back where they were, flat.
  const pinned = (api.store.getPinnedNodeIds?.() ?? []).flatMap((id) => {
    const p = api.layout.getPosition(id);
    return p && finite(p.x) && finite(p.y) ? [{ id, position: { x: p.x!, y: p.y!, z: 0 }, pinned: true }] : [];
  });
  api.setDimensions?.(dimensions);
  if (force && force.dim !== dimensions) force.transitionDimensions(dimensions);
  if (pinned.length) {
    api.store.setPositions?.(new Map(pinned.map((n) => [n.id, [n.position.x, n.position.y, 0]])));
    force?.pinNodes(pinned);
  }
  if (dimensions === 2) api.camera.resetRotation?.();
  return true;
}

/**
 * The canvas is always a dark stage, whatever the page's theme: light and motion read best on it.
 * The engine's midnight theme paints this navy.
 */
export const STAGE_THEME = 'midnight';
export const STAGE = '#0D1B2A';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const finite = (v: number | null | undefined) => typeof v === 'number' && Number.isFinite(v);

/**
 * A page that connects receives the last graph gl-mcp kept, which can come without positions or
 * with a camera at NaN. Its arrival can trail the page's start, and a graph at NaN leaves the
 * engine's force layout at NaN too: everything drawn after it is placed at NaN and never shows,
 * even with a fresh import. Emptying the canvas, not just replacing its graph, clears that.
 */
export function startClean(api: GlApi) {
  const broken = isBroken(api);
  api.nodes.clear();
  if (broken) resetCamera(api);
}

/** Whether the canvas holds nodes or a camera at NaN. */
export function isBroken(api: GlApi) {
  if (!api.camera.getViewState().position.every(finite)) return true;
  return api.nodes.getAll().some((n) => !finite(api.layout.getPosition(n.id)?.x));
}

/** Empty a broken canvas, so the next draw starts clean. Says whether it was broken. */
export function cleanIfBroken(api: GlApi) {
  if (!isBroken(api)) return false;
  api.nodes.clear();
  resetCamera(api);
  return true;
}

function resetCamera(api: GlApi) {
  api.camera.setViewState({ position: [0, 0, 0], cameraZ: 3, rotation: { x: 0, y: 0, z: 0 } });
}

/** Captions name only a few nodes (the wallets, services, times), so they can be read at a glance. */
const CAPTION_SCALE = 2.2;

const PATH_SEGMENT_MS = 450;
const PATH_HOLD_MS = 1800;

/** Start a step's light and motion; returns what stops it. */
export function applyFx(api: GlApi, fx: CanvasFx | undefined): () => void {
  stopFx(api);
  api.style.setEdgeArrowVisible(false); // the moving particles show which way the money goes
  api.style.setCaptionScale(CAPTION_SCALE);
  if (!fx) return () => stopFx(api);
  const timers: ReturnType<typeof setTimeout>[] = [];

  for (const h of fx.halo ?? []) if (h.ids.length) api.style.setNodeHalo(h.ids, h.strength);

  if (fx.flow) {
    // One engine call per brightness step: the engine keeps one intensity per call.
    const steps = new Map<number, string[]>();
    const along = fx.flow.along ? new Set(fx.flow.along.slice(1).map((id, i) => `${fx.flow!.along![i]}>${id}`)) : undefined;
    for (const e of api.edges.getAll()) {
      const flow = along ? (along.has(`${e.sourceId ?? e.source}>${e.targetId ?? e.target}`) ? 1 : 0) : Number(e.properties.flow ?? 0);
      if (!(flow > 0)) continue;
      const step = Math.max(0.15, Math.round(Math.min(1, flow) * 5) / 5);
      steps.set(step, [...(steps.get(step) ?? []), e.id]);
    }
    for (const [intensity, ids] of steps) api.animations.edgeFlow(ids, { color: rgb(fx.flow.color), speed: fx.flow.speed, intensity });
  }

  if (fx.ripple?.ids.length) api.animations.nodeRipple(fx.ripple.ids, { color: rgb(fx.ripple.color), speed: 0.45, rings: 2, intensity: 1 });
  if (fx.breathe?.length) api.animations.nodeBreathe(fx.breathe, { amplitude: 1 });

  if (fx.routes?.paths.length) lightRoutes(api, fx.routes);

  const path = fx.path;
  if (path && path.ids.length > 1) {
    const run = () => {
      api.emphasis.stopAll('pathHighlight');
      api.emphasis.pathHighlight(path.ids, { color: rgb(path.color), segmentDuration: PATH_SEGMENT_MS, holdDuration: PATH_HOLD_MS, leaveTrail: true });
    };
    run();
    timers.push(setInterval(run, (path.ids.length - 1) * PATH_SEGMENT_MS + PATH_HOLD_MS + 1200));
  }

  return () => {
    for (const t of timers) clearTimeout(t);
    stopFx(api);
  };
}

function stopFx(api: GlApi) {
  api.animations.stopAll();
  api.emphasis.stopAll('pathHighlight');
  api.emphasis.stopAll('focusContext');
  api.style.clearNodeHalo();
  api.style.clearEdgeTubeGlow();
}

/**
 * Light the routes the money took, after the path highlight in Kineviz GL's beneficial-ownership
 * example: every route at once, its edges glowing with bright particles running down them, its
 * nodes glowing, and the rest of the graph faded back so the routes read at a glance.
 */
function lightRoutes(api: GlApi, routes: NonNullable<CanvasFx['routes']>) {
  const nodes = [...new Set(routes.paths.flat())];
  const pairs = new Set(routes.paths.flatMap((p) => p.slice(1).map((id, i) => `${p[i]}>${id}`)));
  const edges = api.edges.getAll().filter((e) => pairs.has(`${e.sourceId ?? e.source}>${e.targetId ?? e.target}`)).map((e) => e.id);
  if (routes.fade !== false) api.emphasis.focusContext(nodes, { contextOpacity: 0.12, contextEdgeOpacity: 0.06, focusScale: 1, duration: 450 });
  if (edges.length) {
    api.style.setEdgeTubeGlow(edges, 1);
    api.animations.edgeFlow(edges, { color: rgb(routes.color), speed: 0.55, intensity: 1 });
  }
  api.style.setNodeHalo(nodes, 1);
  const ends = [...new Set(routes.paths.flatMap((p) => [p[0]!, p[p.length - 1]!]))];
  api.animations.nodeRipple(ends, { color: rgb(routes.color), speed: 0.45, rings: 2, intensity: 0.9 });
}

/**
 * The shortest route from each ransom wallet to a node, following the money's direction, as the
 * graph on the canvas holds it; shortest first. None when no ransom reached the node.
 */
export function routesTo(api: GlApi, target: string): string[][] {
  const next = new Map<string, string[]>();
  for (const e of api.edges.getAll()) {
    const from = e.sourceId ?? e.source;
    const to = e.targetId ?? e.target;
    if (!from || !to) continue;
    next.set(from, [...(next.get(from) ?? []), to]);
  }
  const wallets = api.nodes.getAll().filter((n) => n.properties.role === 'Ransom wallet').map((n) => n.id);
  const routes: string[][] = [];
  for (const start of wallets) {
    if (start === target) continue;
    const prev = new Map<string, string | null>([[start, null]]);
    const queue = [start];
    while (queue.length && !prev.has(target)) {
      const at = queue.shift()!;
      for (const n of next.get(at) ?? []) {
        if (prev.has(n)) continue;
        prev.set(n, at);
        queue.push(n);
      }
    }
    if (!prev.has(target)) continue;
    const path: string[] = [];
    for (let at: string | null = target; at; at = prev.get(at) ?? null) path.unshift(at);
    routes.push(path);
  }
  return routes.sort((a, b) => a.length - b.length);
}

/**
 * Something that changes when the canvas holds a different graph: a new import, or nodes added or
 * removed. Restyling and animating leave it alone.
 */
export function graphKey(api: GlApi) {
  return `${api.store._structureEpoch ?? ''}|${api.store.nodeCount}|${api.edges.getAll().length}`;
}

const SETTLE_MIN_MS = 700;
const SETTLE_MAX_MS = 2400;
const SETTLE_SAMPLE_MS = 120;

/**
 * Wait until the graph has stopped moving much: its bounding box changes by under 1% of its size
 * between samples three times in a row, or the time runs out. The layout may keep easing after that, by
 * too little to see.
 */
export async function settle(api: GlApi, cancelled: () => boolean) {
  const start = performance.now();
  let last: number[] | undefined;
  let calm = 0;
  let lost = 0;
  while (!cancelled() && performance.now() - start < SETTLE_MAX_MS) {
    await new Promise((done) => setTimeout(done, SETTLE_SAMPLE_MS));
    const box = bounds(api);
    // Nodes but no position among them, again and again: the canvas is at NaN and will not settle.
    lost = !box && api.store.nodeCount > 0 ? lost + 1 : 0;
    if (lost >= 3) return;
    if (box && last) {
      const size = Math.max(box[2]! - box[0]!, box[3]! - box[1]!, 1e-6);
      const moved = Math.max(...box.map((v, i) => Math.abs(v - last![i]!))) / size;
      calm = moved < 0.01 ? calm + 1 : 0;
      if (calm >= 3 && performance.now() - start >= SETTLE_MIN_MS) return;
    }
    last = box;
  }
}

function bounds(api: GlApi): number[] | undefined {
  const p = api.store.positionProvider?.getPositions?.();
  const n = api.store.nodeCount;
  if (!p || !n) return undefined;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const x = p[i * 3]!;
    const y = p[i * 3 + 1]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    box[0] = Math.min(box[0]!, x);
    box[1] = Math.min(box[1]!, y);
    box[2] = Math.max(box[2]!, x);
    box[3] = Math.max(box[3]!, y);
  }
  return Number.isFinite(box[0]) ? box : undefined;
}

/**
 * Point the camera at the step's nodes: the ones it is about, close enough to read with their
 * neighbours in view, or else the whole graph.
 */
export function frameCamera(api: GlApi, fx: CanvasFx | undefined, durationMs: number, dimensions: Dimensions = 2) {
  const focus = fx?.focus;
  // The fit counts node centres only: the margin keeps big nodes and their rings in view. A graph
  // in space needs more of it, as it turns.
  return focus?.length
    ? api.camera.flyToNodes(focus, { duration: durationMs, scale: 2.4 })
    : api.camera.flyToAll({ duration: durationMs, scale: dimensions === 2 ? 1.3 : 1.8 });
}

type Point = { x: number; y: number; z: number };

/** Routes laid out in lanes, and how to put their nodes back. */
export interface Arrangement {
  key: string;
  restore(durationMs: number): Promise<void>;
}

export const routesKey = (paths: string[][]) => paths.map((p) => p.join('>')).join('|');

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Move nodes to where they should be, eased over a duration; jumps there when it is 0. */
async function glide(api: GlApi, from: Map<string, Point>, to: Map<string, Point>, durationMs: number) {
  const at = (t: number) =>
    [...to].map(([id, b]) => {
      const a = from.get(id) ?? b;
      return { id, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    });
  if (durationMs > 0) {
    const start = performance.now();
    for (;;) {
      const t = Math.min(1, (performance.now() - start) / durationMs);
      api.layout.setPositions(at(ease(t)));
      if (t >= 1) break;
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    }
  }
  api.layout.setPositions(at(1));
}

/**
 * Lay the routes out so they read at a glance: one column per hop, from the ransom wallets on the
 * left to the service on the right, and one lane per route, ordered as the wallets already sit so
 * lanes do not cross. Shared stretches of routes run once, between the lanes that share them. The
 * block sits where the routes' nodes already are, and only those nodes move: they are pinned, so
 * the force layout leaves them there. Returns how to put them back, or nothing when the routes
 * cannot be placed.
 */
export async function arrangeRoutes(api: GlApi, paths: string[][], durationMs: number): Promise<Arrangement | undefined> {
  const routes = paths.filter((p) => p.length > 1);
  if (!routes.length) return undefined;
  const ids = [...new Set(routes.flat())];
  const pos = (id: string): Point | undefined => {
    const p = api.layout.getPosition(id);
    return p && finite(p.x) && finite(p.y) ? { x: p.x!, y: p.y!, z: finite(p.z) ? p.z! : 0 } : undefined;
  };
  const before = new Map<string, Point>();
  for (const id of ids) {
    const p = pos(id);
    if (!p) return undefined;
    before.set(id, p);
  }

  // Column: how many transfers and addresses still lie between a node and the end of its route.
  // Along shortest routes to one end that is the same on every route through the node.
  const toEnd = new Map<string, number>();
  for (const r of routes) r.forEach((id, i) => toEnd.set(id, Math.min(toEnd.get(id) ?? Infinity, r.length - 1 - i)));
  const columns = Math.max(...toEnd.values()) + 1;

  // Lanes in the order the routes' first nodes already sit, top to bottom.
  const order = [...routes].sort((a, b) => before.get(a[0]!)!.y - before.get(b[0]!)!.y);
  const lanes = new Map<string, number[]>();
  order.forEach((r, lane) => {
    for (const id of r) lanes.set(id, [...(lanes.get(id) ?? []), lane - (order.length - 1) / 2]);
  });

  // Size the block from the whole graph: wide enough to read, never wider than half of it.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of api.nodes.getAll()) {
    const p = api.layout.getPosition(n.id);
    if (!p || !finite(p.x) || !finite(p.y)) continue;
    minX = Math.min(minX, p.x!); maxX = Math.max(maxX, p.x!);
    minY = Math.min(minY, p.y!); maxY = Math.max(maxY, p.y!);
  }
  const span = Math.max(maxX - minX, maxY - minY, 1e-6);
  const colGap = Math.min((span * 0.5) / Math.max(1, columns - 1), span * 0.09);
  const laneGap = order.length > 1 ? Math.min(colGap * 1.1, (span * 0.3) / (order.length - 1)) : 0;
  const centre = [...before.values()].reduce((c, p) => ({ x: c.x + p.x / ids.length, y: c.y + p.y / ids.length, z: c.z + p.z / ids.length }), { x: 0, y: 0, z: 0 });

  const after = new Map<string, Point>();
  for (const id of ids) {
    const col = columns - 1 - toEnd.get(id)!;
    const mine = lanes.get(id)!;
    const lane = mine.reduce((a, b) => a + b, 0) / mine.length;
    after.set(id, { x: centre.x + (col - (columns - 1) / 2) * colGap, y: centre.y + lane * laneGap, z: centre.z });
  }

  const pinnedBefore = new Set(api.store.getPinnedNodeIds?.() ?? []);
  // Pinned nodes keep the place they were pinned at, so move first and pin after, then check.
  if (pinnedBefore.size) await api.nodes.unpin(ids.filter((id) => pinnedBefore.has(id)));
  await glide(api, before, after, durationMs);
  await settleAt(api, after, ids);
  return {
    key: routesKey(paths),
    async restore(ms: number) {
      // Back where they were, and free again unless they were pinned before.
      const now = new Map<string, Point>();
      for (const id of ids) now.set(id, pos(id) ?? after.get(id)!);
      await api.nodes.unpin(ids);
      await glide(api, now, before, ms);
      const kept = ids.filter((id) => pinnedBefore.has(id));
      if (kept.length) await settleAt(api, before, kept);
    },
  };
}

/** Pin nodes where they are meant to be, and put back any the layout moved in the meantime. */
async function settleAt(api: GlApi, where: Map<string, Point>, ids: string[]) {
  const off = () =>
    ids.filter((id) => {
      const p = api.layout.getPosition(id);
      const w = where.get(id)!;
      return !p || Math.abs((p.x ?? NaN) - w.x) > 1e-3 || Math.abs((p.y ?? NaN) - w.y) > 1e-3;
    });
  for (let tries = 0; tries < 3; tries++) {
    const moved = off();
    if (moved.length) api.layout.setPositions(moved.map((id) => ({ id, ...where.get(id)! })));
    await api.nodes.pin(ids);
    await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    if (!off().length) return;
  }
}
