/**
 * The page's own layers in the Kineviz GL canvas, drawn with GLSL shaders the page writes:
 *
 * - hud: the nodes a step is about get a rotating ring of ticks and a thin outer circle, the
 *   scanner look of an investigation tool. Nodes themselves are drawn plain, by the engine.
 *
 * It is an instanced quad that shares the engine's own node buffers and its position texture, so
 * it sits exactly on the nodes every frame, follows the layout as it moves, and costs no work on
 * the page. A third duty of the same layer is to tell the page where some nodes are on screen, for the
 * cards drawn beside them.
 *
 * The canvas bundle exports no three.js, so the layer borrows the constructors of the engine's own
 * node mesh. The engine runs WebGL (three's WebGLRenderer and ShaderMaterial).
 */

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** What `layers.mount` hands a layer: the parts used here. */
interface LayerContext {
  cloudScene: Any;
  camera: Any;
  store: Any;
  renderOrder(band: 'overlay' | 'underlay', offset: number): number;
  getNodeSize(id: string): number | undefined;
}

/** Where a node is on the canvas, in CSS pixels from the canvas's top left. */
export interface NodeOnScreen {
  x: number;
  y: number;
  /** The node's drawn radius, in CSS pixels. */
  r: number;
  visible: boolean;
}

/** A box on the canvas, in CSS pixels. */
export interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const VERTEX = /* glsl */ `
precision highp float;
uniform sampler2D positionTexture;
uniform float textureSize;
uniform float nodeSizeScale;
uniform float maxScreenFraction;
uniform vec2 resolution;
uniform float animate;
uniform float t;
uniform float time;
uniform float uSizeFactor;
attribute vec2 corner;
attribute float nodeIndex;
attribute vec3 nodeColor;
attribute float nodeSize;
attribute float nodeOpacity;
attribute float nodeFlags;
attribute vec4 nodeEffects;
attribute vec3 toPosition;
#ifdef MARKED
attribute float aMark;
#endif
varying vec2 vUv;
varying vec3 vTint;
varying float vAlpha;
varying float vSpin;
varying float vPx;

vec3 samplePosition(float idx) {
  float x = mod(idx, textureSize) + 0.5;
  float y = floor(idx / textureSize) + 0.5;
  return texture2D(positionTexture, vec2(x, y) / textureSize).xyz;
}
float screenCap(float px) {
  if (maxScreenFraction < 0.0) return px;
  float maxGrowth = maxScreenFraction * min(resolution.x, resolution.y);
  float knee = maxGrowth * 0.5;
  float over = max(px - knee, 0.0);
  float a = maxGrowth - knee;
  return min(px, knee) + (a * over) / (a + over);
}

void main() {
  float hidden = mod(floor(nodeFlags / 8.0), 2.0);
  float mark = 1.0;
#ifdef MARKED
  mark = aMark;
#endif
  if (hidden > 0.5 || nodeOpacity < 0.02 || mark == 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 p = samplePosition(nodeIndex);
  if (animate > 0.5) p = mix(p, toPosition, t);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  // The engine's own node size: size times 50 over the view depth, 1.5 times when selected.
  float size = nodeSize * nodeSizeScale;
  if (nodeEffects.y > 0.0) size *= 1.0 + nodeEffects.y * 0.15 * sin(time * 3.0);
  float px = size * (50.0 / max(-mv.z, 0.001));
  float selected = mod(nodeFlags, 2.0);
  float lit = mod(floor(nodeFlags / 2.0), 2.0);
  if (selected > 0.5 || lit > 0.5) px *= 1.5;
  px = screenCap(px);
  vec4 clip = projectionMatrix * mv;
  gl_Position = clip + vec4(corner * px * uSizeFactor / resolution * 2.0 * clip.w, 0.0, 0.0);
  vUv = vec2(corner.x + 0.5, 0.5 - corner.y);
  vTint = nodeColor;
  vAlpha = nodeOpacity;
  vSpin = mark;
  vPx = px;
}`;

/** A ring of ticks that turns, broken in three places, and a thin circle outside it. */
const HUD = /* glsl */ `
precision highp float;
uniform float uClock;
varying vec2 vUv;
varying vec3 vTint;
varying float vAlpha;
varying float vSpin;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float turn = uClock * 0.35 * vSpin;
  float f = fract((ang + turn) / 6.2831853 * 48.0);
  float tick = smoothstep(0.28, 0.36, f) * (1.0 - smoothstep(0.62, 0.70, f));
  float gap = step(0.14, fract((ang - turn * 0.5) / 6.2831853 * 3.0));
  float ring = tick * gap * smoothstep(0.71, 0.73, r) * (1.0 - smoothstep(0.80, 0.82, r));
  float thin = smoothstep(0.915, 0.93, r) * (1.0 - smoothstep(0.945, 0.96, r));
  // A bright sweep that runs round the thin circle.
  float sweep = pow(fract((ang - uClock * 0.8 * sign(vSpin)) / 6.2831853), 6.0);
  float a = (ring * 0.8 + thin * (0.35 + 0.65 * sweep)) * vAlpha;
  if (a < 0.003) discard;
  gl_FragColor = vec4(mix(vTint, vec3(1.0), 0.35), a);
}`;

/** The engine's mesh that draws the nodes: an instanced quad per node reading the position texture. */
function findNodeMesh(scene: Any): Any {
  let found: Any = null;
  scene.traverse((o: Any) => {
    if (!found && o.isMesh && !String(o.name).startsWith('trail-') && o.geometry?.attributes?.nodeIndex && o.material?.uniforms?.positionTexture) found = o;
  });
  return found;
}

const SHARED_UNIFORMS = ['positionTexture', 'textureSize', 'nodeSizeScale', 'maxScreenFraction', 'resolution', 'animate', 't', 'time'];
const SHARED_ATTRIBUTES = ['corner', 'position', 'nodeIndex', 'nodeColor', 'nodeSize', 'nodeOpacity', 'nodeFlags', 'nodeEffects', 'toPosition'];
const ADDITIVE_BLENDING = 2;

interface Pass {
  name: string;
  fragment: string;
  sizeFactor: number;
  blending: number;
  band: 'overlay' | 'underlay';
  offset: number;
  marked: boolean;
}

const PASSES: Pass[] = [
  { name: 'hud', fragment: HUD, sizeFactor: 1.7, blending: ADDITIVE_BLENDING, band: 'overlay', offset: 5, marked: true },
];

export interface TrailLayerProps {
  /** Nodes that get the scanner ring. */
  hud: string[];
  /** Nodes whose place on screen the page wants each frame. */
  track: string[];
  onFrame?: (where: Map<string, NodeOnScreen>, bounds: () => ScreenBox | undefined) => void;
}

/**
 * The layer object `layers.mount` expects: mount, update, frame, dispose. Its meshes follow the
 * engine's node mesh: rebuilt when the engine replaces it, re-pointed when it swaps buffers.
 */
export function trailLayer(canvasEl: () => HTMLCanvasElement | null) {
  let ctx: LayerContext | null = null;
  let props: TrailLayerProps = { hud: [], track: [] };
  let source: Any = null; // the engine node mesh the passes were built from
  let meshes: Any[] = [];
  let marks: Any = null; // the hud pass's per-node attribute
  let marksFor = ''; // the node ids and count it was filled for
  let scratch: { v: Any; m: Any } | null = null;
  const clock = { value: 0 };

  const clear = () => {
    for (const m of meshes) {
      m.parent?.remove(m);
      m.material.dispose();
      m.geometry.dispose();
    }
    meshes = [];
    copies.clear();
    marks = null;
    marksFor = '';
    source = null;
  };

  let sourceMaterial: Any = null;

  const build = (engine: Any) => {
    clear();
    source = engine;
    sourceMaterial = engine.material;
    const Mesh = engine.constructor;
    const Geometry = engine.geometry.constructor;
    const Material = engine.material.constructor;
    for (const pass of PASSES) {
      const uniforms: Record<string, unknown> = { uSizeFactor: { value: pass.sizeFactor }, uClock: clock };
      for (const u of SHARED_UNIFORMS) uniforms[u] = engine.material.uniforms[u] ?? { value: 0 };
      const material = new Material({
        vertexShader: VERTEX,
        fragmentShader: pass.fragment,
        uniforms,
        defines: pass.marked ? { MARKED: '' } : {},
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: pass.blending,
      });
      const mesh = new Mesh(new Geometry(), material);
      mesh.name = `trail-${pass.name}`;
      mesh.frustumCulled = false;
      mesh.renderOrder = ctx!.renderOrder(pass.band, pass.offset);
      mesh.userData.marked = pass.marked;
      (engine.parent ?? ctx!.cloudScene).add(mesh);
      meshes.push(mesh);
    }
    sync();
  };

  /**
   * Keep the passes' node buffers in step with the engine's. The passes hold their own copies,
   * refreshed whenever the engine changes one: the engine frees and replaces its buffers when the
   * graph changes, and a pass drawing from a freed buffer is a WebGL error. Node positions are not
   * copied: the passes read the engine's position texture, so they move with the layout for free.
   */
  const copies = new Map<string, { attr: Any; from: Any; version: number }>();
  const copyOf = (name: string, src: Any) => {
    let c = copies.get(name);
    if (!c || c.attr.array.length !== src.array.length) {
      // Arrays of the canvas page's own realm: three checks their type with instanceof.
      const attr = new src.constructor(new src.array.constructor(src.array.length), src.itemSize, src.normalized);
      if (src.meshPerAttribute !== undefined) attr.meshPerAttribute = src.meshPerAttribute;
      c = { attr, from: null, version: -1 };
      copies.set(name, c);
    }
    if (c.from !== src || c.version !== src.version) {
      c.attr.array.set(src.array);
      c.attr.needsUpdate = true;
      c.from = src;
      c.version = src.version;
    }
    return c.attr;
  };

  const sync = () => {
    if (!source) return;
    const theirs = source.geometry;
    const index = theirs.index ? copyOf('index', theirs.index) : null;
    const shared = SHARED_ATTRIBUTES.map((name) => [name, theirs.attributes[name] ? copyOf(name, theirs.attributes[name]) : null] as const);
    const nodes = theirs.attributes.nodeIndex;
    if (!marks || marks.count !== nodes.count) {
      marks = new nodes.constructor(new nodes.array.constructor(nodes.count), 1);
      marksFor = '';
    }
    for (const mesh of meshes) {
      const mine = mesh.geometry;
      if (mine.index !== index) mine.setIndex(index);
      for (const [name, a] of shared) if (a && mine.attributes[name] !== a) mine.setAttribute(name, a);
      if (mesh.userData.marked && mine.attributes.aMark !== marks) mine.setAttribute('aMark', marks);
      mine.instanceCount = Math.min(theirs.instanceCount, nodes.count);
    }
  };

  const fillMarks = () => {
    if (!marks || !ctx) return;
    const key = `${marks.count}|${props.hud.join(',')}|${ctx.store.nodeCount}`;
    if (key === marksFor) return;
    marksFor = key;
    const arr = marks.array as Float32Array;
    arr.fill(0);
    props.hud.forEach((id, i) => {
      const at = ctx!.store.index.getNodeIndex(id);
      // Neighbouring rings turn opposite ways, at slightly different speeds.
      if (at !== undefined && at >= 0 && at < arr.length) arr[at] = (i % 2 ? 1 : -1) * (0.7 + (i % 3) * 0.2);
    });
    marks.needsUpdate = true;
  };

  const locate = () => {
    if (!ctx || !props.onFrame || !props.track.length || !source) return;
    const el = canvasEl();
    if (!el) return;
    const { camera } = ctx;
    if (!scratch) scratch = { v: camera.position.clone(), m: camera.matrixWorldInverse.clone() };
    const { v, m } = scratch;
    m.multiplyMatrices(camera.matrixWorldInverse, source.matrixWorld);
    const positions = ctx.store.positionProvider?.getPositions?.() as Float32Array | undefined;
    const where = new Map<string, NodeOnScreen>();
    const rect = el.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    for (const id of props.track) {
      const at = ctx.store.index.getNodeIndex(id);
      if (at === undefined || at < 0 || !positions) continue;
      v.set(positions[at * 3], positions[at * 3 + 1], positions[at * 3 + 2]).applyMatrix4(m);
      const depth = Math.max(-v.z, 0.001);
      v.applyMatrix4(camera.projectionMatrix);
      const size = ctx.getNodeSize(id) ?? 1;
      const hidden = (ctx.store.nodeState?.hidden?.[at] ?? 0) > 0.5;
      where.set(id, {
        x: rect.left + ((v.x + 1) / 2) * w,
        y: rect.top + ((1 - v.y) / 2) * h,
        r: (size * 50) / depth / 2,
        visible: !hidden && Number.isFinite(v.x) && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2,
      });
    }
    // Where the whole graph is on screen, worked out only when asked: it projects every node.
    const bounds = (): ScreenBox | undefined => {
      if (!positions) return undefined;
      const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
      const n = ctx!.store.nodeCount;
      for (let i = 0; i < n; i++) {
        if ((ctx!.store.nodeState?.hidden?.[i] ?? 0) > 0.5) continue;
        v.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]).applyMatrix4(m).applyMatrix4(camera.projectionMatrix);
        if (!Number.isFinite(v.x)) continue;
        const x = rect.left + ((v.x + 1) / 2) * w;
        const y = rect.top + ((1 - v.y) / 2) * h;
        box.left = Math.min(box.left, x);
        box.right = Math.max(box.right, x);
        box.top = Math.min(box.top, y);
        box.bottom = Math.max(box.bottom, y);
      }
      return Number.isFinite(box.left) ? box : undefined;
    };
    props.onFrame(where, bounds);
  };

  return {
    frameByDefault: true,
    mount(c: LayerContext) {
      ctx = c;
    },
    update(next: TrailLayerProps) {
      props = next;
      marksFor = '';
    },
    frame(seconds: number) {
      if (!ctx) return false;
      clock.value += seconds;
      const engine = findNodeMesh(ctx.cloudScene);
      if (!engine) return false;
      if (engine !== source || engine.material !== sourceMaterial) build(engine);
      sync();
      for (const m of meshes) {
        m.position.copy(engine.position);
        m.quaternion.copy(engine.quaternion);
        m.scale.copy(engine.scale);
        m.visible = engine.visible;
      }
      fillMarks();
      locate();
      return true; // the rings turn: draw again
    },
    dispose() {
      clear();
      ctx = null;
    },
  };
}
