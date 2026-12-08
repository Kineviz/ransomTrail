export interface AuthStatus {
  signedIn: boolean;
  account?: string;
  defaultProject?: string;
  error?: string;
}

export type Theme = 'light' | 'dark';

/** A step of the investigation as the case log lists it, before it is opened. */
export interface ChapterInfo {
  id: string;
  title: string;
  /** The question the step answers, in an investigator's words. */
  question: string;
  /** Kineviz GL features the step shows, for the curious. */
  features: string[];
}

export interface ChapterEstimate {
  id: string;
  /** Bytes the step would bill now; 0 when its answers are already on this computer. */
  bytes: number;
  cached: boolean;
}

export interface Figure {
  value: string;
  label: string;
}

export interface LegendItem {
  label: string;
  color: string;
  shape: 'dot' | 'square' | 'line' | 'hull';
}

export interface ControlOption {
  value: string;
  label: string;
}

/** Something a person can change in a step. Choosing re-draws the step or runs a canvas action. */
export type Control =
  | {
      kind: 'choice';
      id: string;
      label: string;
      options: ControlOption[];
      value: string;
      /**
       * False when a choice keeps the graph as it is and only changes what is lit, such as the
       * chain picked: the canvas stays in view while it changes. Otherwise the step is drawn again.
       */
      redraws?: boolean;
    }
  | { kind: 'player'; id: string; label: string; playing: boolean };

/** A small series drawn as bars next to the canvas, such as payments by week. */
export interface Series {
  title: string;
  unit: string;
  points: { label: string; value: number; highlight?: boolean }[];
}

/** A transaction or address worth keeping, with a link to look it up on a public block explorer. */
export interface Evidence {
  label: string;
  /** Transaction hash or address. */
  id: string;
  kind: 'tx' | 'address';
  note: string;
}

/**
 * Light and motion the page adds once a step is drawn: these run in the canvas engine itself,
 * not through gl verbs. Edges with a numeric `flow` property (0 to 1) carry moving particles.
 */
export interface CanvasFx {
  /**
   * Particles along every edge whose `flow` is above 0, brighter for a higher `flow`; or, with
   * `along`, only along the edges that join these nodes in order.
   */
  flow?: { color: string; speed: number; along?: string[] };
  /** A steady glow behind nodes; later entries win. */
  halo?: { ids: string[]; strength: number }[];
  /** Rings that keep pulsing out from these nodes. */
  ripple?: { ids: string[]; color: string };
  /** Nodes that slowly swell and shrink. */
  breathe?: string[];
  /** Light that runs along this chain of nodes, segment by segment, again and again. */
  path?: { ids: string[]; color: string };
  /**
   * Routes the money took, lit together: their edges glow and carry bright particles, their nodes
   * glow, and everything else on the canvas fades back. Each route is node ids in money order.
   */
  routes?: {
    paths: string[][];
    color: string;
    /** False keeps the rest in full view. */
    fade?: boolean;
    /**
     * Move the routes' nodes into tidy lanes, left to right in the money's direction, where they
     * already are; every other node stays put. They go back when the routes change.
     */
    arrange?: boolean;
  };
  /** Fly the camera to these nodes, with room around them. */
  focus?: string[];
  /** A rotating scanner ring around these nodes, drawn by the page's own shader. */
  hud?: string[];
  /** Cards on a bent leader line beside these nodes: what each is, in a few words. */
  callouts?: Callout[];
}

/** A card the canvas shows beside one node, joined to it by a leader line. */
export interface Callout {
  id: string;
  title: string;
  lines: string[];
  /** The card's accent: the ransom, a service, other money, or a plain fact. */
  tone: 'ransom' | 'service' | 'money' | 'plain';
}

/** What the reading panel shows for an open step. */
export interface ChapterView {
  id: string;
  title: string;
  /** Short paragraphs that read the canvas for the person. */
  story: string[];
  figures: Figure[];
  legend: LegendItem[];
  controls: Control[];
  series?: Series;
  /** What this step found, in one or two sentences. */
  finding?: string;
  evidence?: Evidence[];
  fx?: CanvasFx;
  /** Bytes this opening billed, 0 when every answer came from the cache. */
  billedBytes: number;
}

export interface SessionInfo {
  projectId?: string;
  theme: Theme;
  chapterId?: string;
  /** What each opened step found, by step id: the case log. */
  log: Record<string, string>;
  /** Bytes billed to the project since the app started. */
  billedBytes: number;
  queries: number;
  cacheHits: number;
}
