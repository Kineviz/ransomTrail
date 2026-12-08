import { MAX_HOPS } from '../sql';
import { type CaseData, loadCase, outcome, paymentsQuery, trailQuery } from './case';
import type { Chapter, ChapterBody, ChapterState } from './chapter';
import { btc, COLORS, day, dot, fmt, HOP_RAMP, line, tid, time, type trailGraph, trailIds, trailSets, txEvidence, walletName } from './common';
import { markColors, markedTrail, styleTrail, trailScale } from './trail';

/** Services ranked by the ransom they took in, most first. */
export function rankedServices(c: CaseData) {
  return c.transfers.filter((t) => t.service).sort((a, b) => b.ransomBtc - a.ransomBtc);
}

/**
 * The shortest chain of transfers that carried money from a ransom wallet to this node, following
 * the money's direction. Returns node ids from the wallet to the target, or [] when none does.
 */
export function moneyPath(g: ReturnType<typeof trailGraph>, targetId: string, from?: string): string[] {
  const next = new Map<string, string[]>();
  for (const e of [...g.spent, ...g.paid]) {
    const from = e.from as string;
    if (!next.has(from)) next.set(from, []);
    next.get(from)!.push(e.to as string);
  }
  const starts = from ? [from] : g.wallets.filter((w) => w.role === 'Ransom wallet').map((w) => w.id as string);
  const prev = new Map<string, string | null>(starts.map((s) => [s, null]));
  const queue = [...starts];
  while (queue.length) {
    const at = queue.shift()!;
    if (at === targetId) break;
    for (const n of next.get(at) ?? []) {
      if (prev.has(n)) continue;
      prev.set(n, at);
      queue.push(n);
    }
  }
  if (!prev.has(targetId)) return [];
  const path: string[] = [];
  for (let at: string | null = targetId; at; at = prev.get(at) ?? null) path.unshift(at);
  return path;
}

/**
 * The shortest route from each ransom wallet that sent money to this node, shortest first. The
 * three wallets were emptied separately, so a service the money of more than one reached shows a
 * route from each.
 */
export function moneyRoutes(g: ReturnType<typeof trailGraph>, targetId: string): string[][] {
  return g.wallets
    .filter((w) => w.role === 'Ransom wallet')
    .map((w) => moneyPath(g, targetId, w.id as string))
    .filter((p) => p.length > 1)
    .sort((a, b) => a.length - b.length);
}

/** Where it landed. The services the ransom reached, and the chain of transfers to each. */
export const services: Chapter = {
  id: 'services',
  title: 'Where it landed',
  question: 'Who could say who cashed out?',
  features: ['Rank nodes by betweenness', 'Highlight a path', 'Fly to nodes'],
  defaults: { service: '' },
  queries: () => [paymentsQuery(), trailQuery()],
  logLine: (b) => b.finding,

  async open(ctx, state) {
    const c = await loadCase(ctx);
    const pick = picked(c, state);
    const { g, ranked } = pick;
    const rank = new Map(ranked.map((t, i) => [tid(t.tx), `#${i + 1}`]));
    for (const t of g.transferRows as Record<string, unknown>[]) t.caption = rank.get(t.id as string) ?? '';

    const { canvas } = ctx;
    const sets = trailSets(g);
    await canvas.draw(sets.nodes, sets.edges);
    await styleTrail(ctx, g);
    const k = trailScale(g);
    await canvas.run('colorByProperty', { property: 'mark', mode: 'ordinal', colorMap: markColors() });
    // Services sized by the ransom they took. The routes picked are lit by the page (fx), not
    // restyled, so another service can be picked without drawing the graph again.
    await canvas.run('data_style', {
      overrides: { nodes: Object.fromEntries(ranked.map((t) => [tid(t.tx), { size: k * (1.9 + Math.min(2.2, t.ransomBtc / 4)) }])) },
      captions: [{ category: 'Transfer', property: 'caption' }],
    });
    // Which addresses does the most money have to pass through? Betweenness finds the choke points.
    const central = await canvas.try('findCentral', { measure: 'betweenness', topN: 5 });
    const choke = ((central?.data as { ranked?: { id: string }[] } | undefined)?.ranked ?? []).map((r) => r.id).filter((id) => id.startsWith('W:'));
    state.choke = choke.join(' ');
    return body(c, state, pick, choke);
  },

  /** Another service picked: the graph stays as it is; only the routes lit and the cards change. */
  async act(ctx, control, state) {
    if (control !== 'service') return undefined;
    const c = await loadCase(ctx);
    const pick = picked(c, state);
    return body(c, state, pick, (state.choke ?? '').split(' ').filter(Boolean));
  },
};

/** The services ranked, the one picked, and the chain of transfers that carried ransom to it. */
function picked(c: CaseData, state: ChapterState) {
  const g = markedTrail(c, MAX_HOPS);
  const ranked = rankedServices(c).slice(0, 6);
  if (!ranked.some((t) => t.tx === state.service)) state.service = ranked[0]?.tx ?? '';
  const target = ranked.find((t) => t.tx === state.service);
  const routes = target ? moneyRoutes(g, tid(target.tx)) : [];
  const path = routes[0] ?? [];
  return { g, ranked, target, path, routes };
}

function body(c: CaseData, state: ChapterState, { g, ranked, target, path, routes }: ReturnType<typeof picked>, choke: string[]): ChapterBody {
  const out = outcome(c);
  const hops = path.filter((id) => id.startsWith('T:')).length - 1;
  const from = path[0] ? walletName(path[0].slice(2)) : '';
  return {
    story: [
      'Violet transfers pool money from dozens to hundreds of addresses at once: exchanges, brokers and swap services taking deposits. Each is sized by the ransom it took in, by the haircut estimate.',
      'A service is where the anonymous trail meets a business that keeps records: who opened the account, from where, and where the money went next. It is the point where investigators send a legal request, and where a compliance team can freeze funds.',
      'News reports in August 2017 said the WannaCry bitcoin was swapped through the ShapeShift service into Monero, a coin built to be far harder to trace. The ledger here shows the money reaching services within days; it cannot by itself name them.',
      choke.length ? `Betweenness ranks the addresses the most chains of transfers pass through. The top ${fmt(choke.length)} are choke points: watch them, and much of the trail is covered.` : '',
      'Pick a service to light up the routes that carried ransom to it: the shortest from each ransom wallet whose money got there. Everything else fades back. Click any node to see the routes to it.',
    ].filter(Boolean),
    finding: `About ${btc(out.intoServices, 1)} of the ${btc(out.paid, 1)} ransom reached ${fmt(rankedServices(c).length)} services within two weeks; ${btc(out.unspent, 1)} was still sitting unspent.${
      target && hops >= 0 ? ` Service #${ranked.indexOf(target) + 1} took ${btc(target.ransomBtc, 1)} on ${day(target.ts)}, ${fmt(hops)} ${hops === 1 ? 'hop' : 'hops'} from ${from}.` : ''
    }`,
    figures: [
      { value: btc(out.intoServices, 1), label: 'ransom into services' },
      { value: fmt(rankedServices(c).length), label: 'services reached' },
      { value: btc(out.unspent, 1), label: 'still unspent after two weeks' },
      ...(target ? [{ value: `${fmt(Math.max(0, hops))}`, label: 'hops to the service picked' }] : []),
    ],
    series: {
      title: 'Ransom taken in by the largest services',
      unit: 'BTC',
      points: ranked.map((t, i) => ({ label: `#${i + 1}`, value: Math.round(t.ransomBtc * 100) / 100, highlight: t.tx === state.service })),
    },
    evidence: ranked.slice(0, 3).map((t, i) => txEvidence(`Service deposit #${i + 1}`, t.tx, `${day(t.ts)}, ${time(t.ts)}: ${fmt(t.nIn)} inputs, about ${btc(t.ransomBtc, 2)} of it ransom`)),
    legend: [
      dot('Ransom wallet', COLORS.ransom),
      dot('Service', COLORS.service),
      dot('Hops, fading further out', HOP_RAMP[3]!),
      dot('Other money mixed in', COLORS.other),
      line('Routes to the service picked', ROUTE),
    ],
    fx: {
      halo: [{ ids: [...trailIds(g).services, ...choke], strength: 0.8 }],
      ripple: target ? { ids: [tid(target.tx)], color: COLORS.service } : undefined,
      routes: routes.length ? { paths: routes, color: ROUTE, arrange: true } : undefined,
      focus: routes.length ? [...new Set(routes.flat())] : undefined,
      hud: routes.length ? [...new Set([...routes.map((r) => r[0]!), tid(target!.tx)])] : choke,
      callouts:
        target && path.length > 1
          ? [
              { id: path[0]!, title: from, lines: [routes.length > 1 ? `the shortest of ${fmt(routes.length)} routes starts here` : 'where the route starts'], tone: 'ransom' as const },
              {
                id: tid(target.tx),
                title: `Service #${ranked.indexOf(target) + 1}`,
                lines: [`${btc(target.ransomBtc)} of ransom, ${fmt(target.nIn)} inputs`, `${day(target.ts)}, ${fmt(hops)} ${hops === 1 ? 'hop' : 'hops'} out`],
                tone: 'service' as const,
              },
            ]
          : [],
    },
    controls: controls(state.service ?? '', ranked),
  };
}

/** The routes' light: warm gold, apart from the red ransom and the violet services. */
const ROUTE = '#FFD166';

function controls(value: string, ranked: ReturnType<typeof rankedServices>): ChapterBody['controls'] {
  return [
    {
      kind: 'choice',
      id: 'service',
      label: 'Chain to',
      value,
      redraws: false,
      options: ranked.map((t, i) => ({ value: t.tx, label: `#${i + 1}: ${btc(t.ransomBtc, 1)} on ${day(t.ts).replace(' 2017', '')}` })),
    },
  ];
}

