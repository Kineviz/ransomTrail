import { useState } from 'react';
import type { Series } from '../../shared/types';

const W = 340;
const H = 120;
const TOP = 14;
const BASE = H - 18;

/** One series as columns, such as bitcoin paid in by week. Hover a column to read it. */
export function Bars({ series }: { series: Series }) {
  const [hover, setHover] = useState<number>();
  const n = series.points.length;
  const max = Math.max(1, ...series.points.map((p) => p.value));
  const slot = W / n;
  const bar = Math.min(24, Math.max(2, slot - 2));
  const scale = (v: number) => ((BASE - TOP) * v) / max;
  const lit = series.points.filter((p) => p.highlight);
  const shown = hover !== undefined ? series.points[hover] : lit.length === 1 ? lit[0] : undefined;
  const labelEvery = n <= 10 ? 1 : n <= 16 ? 3 : 6;
  const num = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const r = Math.min(4, bar / 2);

  return (
    <figure className="bars">
      <figcaption>
        <span>{series.title}</span>
        <span className="bars-readout" aria-live="polite">
          {shown ? `${shown.label}: ${num(shown.value)} ${series.unit}` : ' '}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.title} onMouseLeave={() => setHover(undefined)}>
        <line x1="0" x2={W} y1={BASE + 0.5} y2={BASE + 0.5} className="bars-axis" />
        <text x="0" y="9" className="bars-tick">
          {num(max)} {series.unit}
        </text>
        <line x1="0" x2={W} y1={TOP + 0.5} y2={TOP + 0.5} className="bars-grid" />
        {series.points.map((p, i) => {
          const h = scale(p.value);
          const c = Math.min(r, h);
          const x = i * slot + (slot - bar) / 2;
          const cls = ['bar', p.highlight ? 'on' : '', hover === i ? 'hover' : ''].join(' ');
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={i * slot} y={TOP} width={slot} height={BASE - TOP + 2} className="bar-hit" />
              {h > 0 && <path className={cls} d={`M${x},${BASE} v${-(h - c)} q0,${-c} ${c},${-c} h${bar - 2 * c} q${c},0 ${c},${c} v${h - c} z`} />}
              {i % labelEvery === 0 && (
                <text x={i * slot + slot / 2} y={H - 4} className="bars-tick" textAnchor={i === 0 ? 'start' : 'middle'}>
                  {p.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <table className="visually-hidden">
        <caption>{series.title}</caption>
        <tbody>
          {series.points.map((p, i) => (
            <tr key={i}>
              <th scope="row">{p.label}</th>
              <td>
                {num(p.value)} {series.unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
