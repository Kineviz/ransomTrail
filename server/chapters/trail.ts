import { MAX_HOPS, SERVICE_WIDTH } from '../sql';
import { type CaseData, loadCase, paymentsQuery, trailQuery } from './case';
import type { Chapter, ChapterBody } from './chapter';
import type { CanvasFx } from '../../shared/types';
import { btc, COLORS, day, dot, fmt, HOP_RAMP, line, pct, sizeByWeight, trailGraph, trailIds, trailSets } from './common';

/** The color each mark gets: ransom red, hops in one blue from light to dark, services violet. */
export function markColors(): Record<string, string> {
  return {
    'Ransom wallet': COLORS.ransom,
    'Cash-out': COLORS.ransom,
    Service: COLORS.service,
    'Other money mixed in': COLORS.other,
    ...Object.fromEntries(HOP_RAMP.map((c, i) => [`Hop ${i + 1}`, c])),
  };
}

/** The trail up to a hop, with every node marked by what it is or how far out it sits. */
export function markedTrail(c: CaseData, hops: number) {
  const g = trailGraph(c, hops, (t) => ({ mark: t.service ? 'Service' : t.hop === 0 ? 'Cash-out' : `Hop ${t.hop}` }));
  for (const w of g.wallets) {
    const hop = w.hop as number;
    w.mark = w.role === 'Ransom wallet' ? 'Ransom wallet' : w.role === 'Other money mixed in' ? 'Other money mixed in' : `Hop ${Math.min(Math.max(hop, 1), MAX_HOPS)}`;
  }
  return g;
}

/**
 * Style shared by the steps that draw the trail. The force layout packs the trail into the
 * canvas, so nodes stay large enough to read; moving particles show the money's direction.
 */
export async function styleTrail(ctx: Parameters<Chapter['open']>[0], g: ReturnType<typeof trailGraph>) {
  const { canvas } = ctx;
  await canvas.run('data_style', {
    relationships: {
      SPENT: { color: COLORS.edge, widthBy: { property: 'btc', minWidth: 0.4, maxWidth: 2.6 } },
      PAID: { color: COLORS.edge, widthBy: { property: 'btc', minWidth: 0.4, maxWidth: 2.6 } },
    },
    captions: [{ category: 'Wallet', property: 'caption' }, { category: 'Transfer', property: 'caption' }],
  });
  const k = trailScale(g);
  await sizeByWeight(canvas, { Wallet: [0.9 * k, 2.6 * k], Transfer: [1.1 * k, 3 * k] });
  const { ransom, services } = trailIds(g);
  await canvas.run('data_style', {
    overrides: { nodes: Object.fromEntries([...ransom.map((id) => [id, { size: 3 * k }]), ...services.map((id) => [id, { size: 2.9 * k }])]) },
  });
}

/**
 * How much larger to draw nodes in a large trail. The force layout spreads a graph over a width
 * that grows with the square root of its nodes, so sizes follow the same curve, up to twice.
 */
export function trailScale(g: ReturnType<typeof trailGraph>) {
  const n = g.wallets.length + g.transferRows.length;
  return Math.round(Math.min(2, Math.max(1, Math.sqrt(n / 300))) * 100) / 100;
}

/** The trail's light: money running along every edge, the wallets and services glowing. */
export function trailFx(g: ReturnType<typeof trailGraph>): CanvasFx {
  const { all, ransom, services } = trailIds(g);
  return {
    flow: { color: COLORS.ransom, speed: 0.35 },
    halo: [
      { ids: all, strength: 0.3 },
      { ids: [...ransom, ...services], strength: 1 },
    ],
    ripple: { ids: ransom, color: COLORS.ransom },
  };
}

/** Following the money. The trail grows a hop at a time from the cash-out. */
export const trail: Chapter = {
  id: 'trail',
  title: 'Following the money',
  question: 'Where did the bitcoin go next?',
  features: ['Layered layout', 'Color by property', 'Trace reach from a node'],
  defaults: { hops: '4' },
  queries: () => [paymentsQuery(), trailQuery()],
  logLine: (b) => b.finding,

  async open(ctx, state) {
    const c = await loadCase(ctx);
    const hops = Math.min(MAX_HOPS, Math.max(1, Number(state.hops) || 4));
    const g = markedTrail(c, hops);
    const { canvas } = ctx;
    const sets = trailSets(g);
    await canvas.draw(sets.nodes, sets.edges);
    await styleTrail(ctx, g);
    await canvas.run('colorByProperty', { property: 'mark', mode: 'ordinal', colorMap: markColors() });
    // How far does the money reach from one ransom wallet, counting wallets and transfers?
    const start = g.wallets.find((w) => w.role === 'Ransom wallet')!;
    const reach = await canvas.try('traceInfluence', { from: start.id as string, depth: Math.min(10, hops * 2 + 1) });
    const reached = ((reach?.data as { reached?: unknown[] } | undefined)?.reached ?? []).length;

    const shown = g.transfers;
    const plain = shown.filter((t) => !t.service && t.hop > 0);
    const twoOut = plain.filter((t) => t.nOut === 2).length;
    const services = shown.filter((t) => t.service);
    const lastTs = shown.reduce((a, t) => (t.ts > a ? t.ts : a), shown[0]!.ts);
    const perHop = Array.from({ length: MAX_HOPS + 1 }, (_, h) => c.transfers.filter((t) => t.hop === h).length);

    return {
      story: [
        'A bitcoin transfer spends earlier outputs and creates new ones, so the money can be followed: find who spent each new output, then who spent theirs, one hop at a time. The large red nodes are the ransom wallets; the blues fade with each hop further out, and the moving light is the money, dimmer where less of it is ransom.',
        `${pct(twoOut, plain.length)} of the ordinary transfers here have exactly two outputs: one payment and one “change” back to the sender. A run of these, each shaving a little off, is called a peel chain, a common way to break a large sum into amounts that draw less attention.`,
        `Transfers with more than ${SERVICE_WIDTH} inputs or outputs pool many people’s money, the way exchanges and swap services do. They are violet, and the trail stops at them: past a service, the ransom can no longer be told apart from everyone else’s money.`,
        'Add hops to watch the trail widen. Grey wallets brought other money into a transfer on the trail.',
      ],
      finding: `Within ${hops} ${hops === 1 ? 'hop' : 'hops'} the money passed through ${fmt(shown.length)} transfers and ${fmt(g.wallets.length)} addresses by ${day(lastTs)}${services.length ? `, and reached ${fmt(services.length)} ${services.length === 1 ? 'service' : 'services'}` : ''}. From one ransom wallet the canvas can trace ${fmt(reached)} wallets and transfers.`,
      figures: [
        { value: fmt(shown.length), label: 'transfers' },
        { value: fmt(g.wallets.length), label: 'addresses' },
        { value: fmt(services.length), label: 'services reached' },
        { value: pct(twoOut, plain.length), label: 'transfers with two outputs' },
      ],
      series: {
        title: 'Transfers at each hop',
        unit: 'transfers',
        points: perHop.map((n, h) => ({ label: h === 0 ? 'Out' : String(h), value: n, highlight: h <= hops })),
      },
      legend: [
        dot('Ransom wallet', COLORS.ransom),
        dot('Cash-out', COLORS.ransom),
        dot(`Hop 1 to ${hops}, light to dark`, HOP_RAMP[Math.min(hops, HOP_RAMP.length) - 1]!),
        dot('Service', COLORS.service),
        dot('Other money mixed in', COLORS.other),
        line('Money moving, wider for more', COLORS.ransom),
      ],
      fx: {
        ...trailFx(g),
        hud: [...trailIds(g).ransom, ...services.slice(0, 6).map((t) => `T:${t.tx}`)],
        callouts: [...services]
          .sort((a, b) => b.ransomBtc - a.ransomBtc)
          .slice(0, 2)
          .map((t) => ({ id: `T:${t.tx}`, title: `Service, ${fmt(t.nIn)} inputs`, lines: [`${btc(t.ransomBtc)} of ransom`, `hop ${t.hop}, ${day(t.ts)}`], tone: 'service' as const })),
      },
      controls: controls(hops),
    };
  },
};

function controls(hops: number): ChapterBody['controls'] {
  return [
    {
      kind: 'choice',
      id: 'hops',
      label: 'Follow the money for',
      value: String(hops),
      // More or fewer hops of the same trail: the nodes that stay keep their places, so the
      // canvas changes in place.
      redraws: false,
      options: Array.from({ length: MAX_HOPS }, (_, i) => ({ value: String(i + 1), label: `${i + 1} ${i === 0 ? 'hop' : 'hops'}` })),
    },
  ];
}
