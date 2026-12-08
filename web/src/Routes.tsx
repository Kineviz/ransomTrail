import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { NodeOnScreen } from './layers';

export interface RoutesHandle {
  /** Called every frame with where the routes' nodes are on screen. */
  frame(where: Map<string, NodeOnScreen>): void;
}

/** How far before a node's rim a route's line stops, in CSS pixels. */
const RIM_GAP = 2;
/** How long the spark takes over one transfer, and how far behind it starts on the next. */
const SPARK_S = 1.1;

/**
 * Routes the money took, drawn over the canvas after the path highlight in Kineviz GL's
 * beneficial-ownership example: a broad soft glow, a bright core and a spark of light that runs
 * down each route in the money's direction, segment after segment. Lines stop at each node's rim,
 * so the nodes stay in view. The lines follow the nodes every frame, through the layout and the
 * camera's moves.
 */
export const Routes = forwardRef<RoutesHandle, { paths: string[][]; color: string; live: boolean }>(function Routes({ paths, color, live }, ref) {
  const root = useRef<SVGSVGElement>(null);
  const segments = paths.flatMap((p, r) => p.slice(1).map((to, i) => ({ key: `${r}:${i}`, from: p[i]!, to, step: i })));

  useImperativeHandle(ref, () => ({
    frame(where) {
      const el = root.current;
      if (!el || !live) return;
      for (const s of segments) {
        const a = where.get(s.from);
        const b = where.get(s.to);
        const shown = Boolean(a?.visible && b?.visible);
        const parts = el.querySelectorAll<SVGLineElement>(`[data-seg="${s.key}"]`);
        for (const line of parts) line.classList.toggle('off', !shown);
        if (!a || !b || !shown) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        const cut = (r: number) => Math.min((r + RIM_GAP) / Math.max(len, 1e-6), 0.45);
        const ta = cut(a.r);
        const tb = 1 - cut(b.r);
        for (const line of parts) {
          line.setAttribute('x1', String(a.x + dx * ta));
          line.setAttribute('y1', String(a.y + dy * ta));
          line.setAttribute('x2', String(a.x + dx * tb));
          line.setAttribute('y2', String(a.y + dy * tb));
        }
      }
    },
  }));

  return (
    <svg className={live && segments.length ? 'routes' : 'routes idle'} ref={root} aria-hidden="true" style={{ ['--route' as string]: color }}>
      <defs>
        <filter id="route-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
      </defs>
      {segments.map((s) => (
        <g key={s.key}>
          <line data-seg={s.key} className="route-glow off" filter="url(#route-glow)" />
          <line data-seg={s.key} className="route-core off" />
          <line data-seg={s.key} className="route-spark off" pathLength={1} style={{ animationDelay: `${s.step * SPARK_S * 0.6}s`, animationDuration: `${SPARK_S}s` }} />
        </g>
      ))}
    </svg>
  );
});
