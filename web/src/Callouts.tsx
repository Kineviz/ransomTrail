import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { Callout } from '../../shared/types';
import type { NodeOnScreen, ScreenBox } from './layers';

export interface CalloutsHandle {
  /**
   * Move every card to where its node is now. Called once per canvas frame. With `keepClear`, the
   * bounds are a small lit block that no card may cover: a card with no room beside it goes above
   * or below it instead.
   */
  frame(where: Map<string, NodeOnScreen>, bounds: () => ScreenBox | undefined, keepClear?: boolean): void;
  /** Forget where the cards sit, so each is placed afresh at the next frame. */
  replace(): void;
}

/** Where a card sits, relative to its node: set once when it first shows, then kept. */
interface Place {
  /** Which way the card goes: 1 to the right, -1 to the left. */
  side: 1 | -1;
  /** Whether the leader leaves the node upwards (-1) or downwards (1). */
  up: 1 | -1;
  /** From the node's rim to the bend, in pixels: at 45 degrees unless there is no room. */
  dx: number;
  dy: number;
  /** From the bend, level, to the card. */
  run: number;
}

const RIM_GAP = 4;
const MIN_RUN = 22; // the shortest level part of a leader
const RISE = 34; // how far above or below its node a card starts
const SPACING = 10; // between two cards on one side
const CLEAR = 28; // between the graph and a column of cards
const EDGE = 10; // between a card and the canvas's edge

/**
 * Cards beside nodes, each joined to its node by a leader line that leaves the node at 45 degrees
 * and bends level into the card. Cards go out from the middle of the graph into a column just
 * clear of it, where there is room, so they do not cover the nodes; cards in a column are spaced
 * so they never overlap. Once placed, a card keeps its place relative to its node, so it moves
 * with the node and never jumps.
 */
export const Callouts = forwardRef<CalloutsHandle, { items: Callout[]; live: boolean }>(function Callouts({ items, live }, ref) {
  const root = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<string, Place>());
  const key = items.map((c) => c.id).join('|');

  // The canvas drew again: place every card afresh. Cards that stay keep their places.
  useEffect(() => {
    places.current.clear();
  }, [live]);
  useEffect(() => {
    const ids = new Set(items.map((c) => c.id));
    for (const id of places.current.keys()) if (!ids.has(id)) places.current.delete(id);
  }, [key]);

  useImperativeHandle(ref, () => ({
    replace() {
      places.current.clear();
    },
    frame(where, bounds, keepClear = false) {
      const el = root.current;
      if (!el || !live) return;
      const box = el.getBoundingClientRect();
      const fresh = items.filter((c) => !places.current.has(c.id) && where.get(c.id)?.visible);
      if (fresh.length) {
        place(el, items, where, bounds(), box.width, box.height, places.current, keepClear);
        for (const c of fresh) for (const part of parts(el, c.id)) part?.classList.remove('in');
        requestAnimationFrame(() => {
          for (const c of fresh) for (const part of parts(el, c.id)) part?.classList.add('in');
        });
      }
      for (const c of items) {
        const [card, leader, ring] = parts(el, c.id);
        const at = where.get(c.id);
        const p = places.current.get(c.id);
        const shown = Boolean(at?.visible && p);
        for (const part of [card, leader, ring]) part?.classList.toggle('off', !shown);
        if (!at || !p || !shown || !card || !leader || !ring) continue;
        const rim = { x: at.x + p.side * (at.r + RIM_GAP) * Math.SQRT1_2, y: at.y + p.up * (at.r + RIM_GAP) * Math.SQRT1_2 };
        const bend = { x: rim.x + p.side * p.dx, y: rim.y + p.dy };
        const end = { x: bend.x + p.side * p.run, y: bend.y };
        leader.setAttribute('points', `${rim.x},${rim.y} ${bend.x},${bend.y} ${end.x},${end.y}`);
        ring.setAttribute('cx', String(at.x));
        ring.setAttribute('cy', String(at.y));
        ring.setAttribute('r', String(at.r + RIM_GAP));
        const left = p.side > 0 ? end.x : end.x - card.offsetWidth;
        card.style.transform = `translate(${Math.round(left)}px, ${Math.round(end.y - card.offsetHeight / 2)}px)`;
      }
    },
  }));

  return (
    <div className={live ? 'callouts' : 'callouts idle'} ref={root} aria-hidden={!live || !items.length}>
      <svg className="callout-lines">
        {items.map((c) => (
          <g key={c.id} className={`tone-${c.tone}`}>
            <circle data-ring={c.id} className="callout-ring off" r="0" />
            <polyline data-leader={c.id} className="callout-leader off" pathLength={1} points="" />
          </g>
        ))}
      </svg>
      {items.map((c) => (
        <div key={c.id} data-card={c.id} className={`callout-card off tone-${c.tone}`}>
          <p className="callout-title">{c.title}</p>
          {c.lines.map((l) => (
            <p key={l} className="callout-line">
              {l}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
});

function parts(el: HTMLElement, id: string) {
  const q = CSS.escape(id);
  return [
    el.querySelector<HTMLElement>(`[data-card="${q}"]`),
    el.querySelector<SVGPolylineElement>(`[data-leader="${q}"]`),
    el.querySelector<SVGCircleElement>(`[data-ring="${q}"]`),
  ] as const;
}

/**
 * Choose each card's side, height and column: out from the middle of the graph, then spaced top to
 * bottom on each side so no two cards overlap, in a column just clear of the graph where it fits.
 */
function place(el: HTMLElement, items: Callout[], where: Map<string, NodeOnScreen>, graph: ScreenBox | undefined, width: number, height: number, out: Map<string, Place>, keepClear = false) {
  const box = graph ?? { left: width / 2, right: width / 2, top: height / 2, bottom: height / 2 };
  const middle = (box.left + box.right) / 2;
  const measured = items.map((c) => {
    const at = where.get(c.id) ?? { x: -1e4, y: -1e4, r: 0, visible: false };
    const card = el.querySelector<HTMLElement>(`[data-card="${CSS.escape(c.id)}"]`);
    const w = card?.offsetWidth ?? 160;
    let side: 1 | -1 = at.x >= middle ? 1 : -1;
    // Unless there is no room that way on the canvas.
    if (side > 0 && at.x + at.r + MIN_RUN + 40 + w > width - EDGE) side = -1;
    else if (side < 0 && at.x - at.r - MIN_RUN - 40 - w < EDGE) side = 1;
    const outward: 1 | -1 = at.x >= middle ? 1 : -1;
    return { c, at, side, flipped: side !== outward, w, h: card?.offsetHeight ?? 40 };
  });
  // Every card already placed, on either side, so a card never lands on another side's card.
  const taken: { l: number; r: number; t: number; b: number }[] = [];
  for (const side of [1, -1] as const) {
    const mine = measured
      .filter((m) => m.side === side)
      .map((m) => {
        const up: 1 | -1 = m.at.y < (box.top + box.bottom) / 2 ? -1 : 1;
        const rimY = m.at.y + up * (m.at.r + RIM_GAP) * Math.SQRT1_2;
        return { ...m, up, rimY, want: rimY + up * RISE };
      })
      .sort((a, b) => a.want - b.want);
    let floor = EDGE;
    for (const m of mine) {
      const rimX = m.at.x + side * (m.at.r + RIM_GAP) * Math.SQRT1_2;
      const column = side > 0 ? box.right + CLEAR : box.left - CLEAR;
      const besideFits = !m.flipped && (side > 0 ? column + m.w <= width - EDGE : column - m.w >= EDGE);
      // No room beside a block that must stay clear: above it or below it, whichever way the
      // leader already leaves the node.
      const want = keepClear && !besideFits ? (m.up < 0 ? Math.min(m.want, box.top - CLEAR - m.h / 2) : Math.max(m.want, box.bottom + CLEAR + m.h / 2)) : m.want;
      let y = Math.min(height - EDGE - m.h / 2, Math.max(want, floor + m.h / 2));
      const kept = out.get(m.c.id);
      // Close to the node, or in a column just clear of the graph when the card goes outwards and
      // fits there; never off the canvas.
      const shape = (cy: number) => {
        const dy = cy - m.rimY;
        const near = rimX + side * (Math.max(12, Math.abs(dy)) + MIN_RUN);
        let edge = besideFits && side * (column - near) > 0 ? column : near;
        edge = side > 0 ? Math.min(edge, width - EDGE - m.w) : Math.max(edge, EDGE + m.w);
        // Pulled back by the canvas's edge: a steeper bend, so the leader still reaches the card.
        const dx = Math.max(6, Math.min(Math.max(12, Math.abs(dy)), side * (edge - rimX) - MIN_RUN));
        const run = Math.max(0, side * (edge - (rimX + side * dx)));
        const left = side > 0 ? edge : edge - m.w;
        return { place: { side, up: m.up, dx, dy, run }, rect: { l: left, r: left + m.w, t: cy - m.h / 2, b: cy + m.h / 2 } };
      };
      let made = kept ? { place: kept, rect: shape(m.rimY + kept.dy).rect } : shape(y);
      for (let tries = 0; !kept && tries < 8; tries++) {
        const hit = taken.find((o) => made.rect.l < o.r + SPACING && made.rect.r > o.l - SPACING && made.rect.t < o.b + SPACING && made.rect.b > o.t - SPACING);
        if (!hit) break;
        if (keepClear && !besideFits) {
          // Stack away from the block, never into it: further up above it, or else below it.
          const above = hit.t - SPACING - m.h / 2;
          const under = Math.max(hit.b + SPACING + m.h / 2, box.bottom + CLEAR + m.h / 2);
          y = m.up < 0 && above >= EDGE + m.h / 2 ? above : under;
          if (y > height - EDGE - m.h / 2) break;
          made = shape(y);
          continue;
        }
        const below = hit.b + SPACING + m.h / 2;
        if (below > height - EDGE - m.h / 2) break;
        y = below;
        made = shape(y);
      }
      taken.push(made.rect);
      floor = made.rect.b + SPACING;
      if (!kept) out.set(m.c.id, made.place);
    }
  }
}
