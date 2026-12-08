import { MAX_HOPS } from '../sql';
import { loadCase, paymentsQuery, trailQuery } from './case';
import type { Chapter, ChapterBody } from './chapter';
import type { Callout } from '../../shared/types';
import { btc, COLORS, dot, fmt, line, pct, SHARE_RAMP, tid, trailIds, trailSets, weight } from './common';
import { markedTrail, styleTrail, trailScale } from './trail';

/**
 * Mixed with other money. Each transfer colored by how much of it is ransom, by the haircut
 * method: a transfer passes on the ransom share of what went into it.
 */
export const mixing: Chapter = {
  id: 'mixing',
  title: 'Mixed with other money',
  question: 'How much of each transfer is still ransom?',
  features: ['Sequential color by property', 'Size by property', 'Select nodes'],
  defaults: { hops: String(MAX_HOPS) },
  queries: () => [paymentsQuery(), trailQuery()],
  logLine: (b) => b.finding,

  async open(ctx, state) {
    const c = await loadCase(ctx);
    const hops = Math.min(MAX_HOPS, Math.max(1, Number(state.hops) || MAX_HOPS));
    const g = markedTrail(c, hops);
    for (const t of g.transferRows as Record<string, unknown>[]) t.ransom_weight = weight(t.ransom_btc as number);
    for (const w of g.wallets) w.mixed = w.role === 'Other money mixed in' ? 'Other money' : w.role === 'Ransom wallet' ? 'Ransom wallet' : 'On the trail';
    const { canvas } = ctx;
    const sets = trailSets(g);
    await canvas.draw(sets.nodes, sets.edges);
    await styleTrail(ctx, g);
    await canvas.run('colorByProperty', { property: 'share', mode: 'sequential', category: 'Transfer', colorFrom: SHARE_RAMP[0], colorTo: SHARE_RAMP[SHARE_RAMP.length - 1] });
    await canvas.run('colorByProperty', {
      property: 'mixed',
      mode: 'ordinal',
      category: 'Wallet',
      colorMap: { 'Ransom wallet': COLORS.ransom, 'On the trail': COLORS.payer, 'Other money': COLORS.other },
    });
    const k = trailScale(g);
    await canvas.run('sizeByProperty', { property: 'ransom_weight', category: 'Transfer', minSize: 1 * k, maxSize: 2.8 * k });
    // Pick out the transfers that are mostly other people's money.
    await canvas.try('selectNodes', { filter: { ids: g.transferRows.filter((t) => t.share < 0.5 && t.role !== 'Service').map((t) => t.id) } });

    const byHop = Array.from({ length: hops }, (_, i) => {
      const ts = g.transfers.filter((t) => t.hop === i + 1);
      const total = ts.reduce((s, t) => s + t.inBtc, 0);
      const ransom = ts.reduce((s, t) => s + t.ransomBtc, 0);
      return { hop: i + 1, total, ransom, share: total ? ransom / total : 0 };
    });
    const other = g.wallets.filter((w) => w.role === 'Other money mixed in').length;
    const lastShare = byHop[byHop.length - 1]?.share ?? 0;
    const mostlyOther = g.transferRows.filter((t) => t.share < 0.5 && t.role !== 'Service').length;

    return {
      story: [
        'Not every bitcoin in a transfer on the trail is ransom. Other money joins whenever a transfer spends the ransom together with outputs from elsewhere, so each hop dilutes it.',
        'Investigators estimate how much is still ransom with the haircut method: a transfer passes on the share of ransom in what went into it. Half ransom in means half ransom in every output.',
        `Transfers are colored from slate (no ransom) to red (all ransom) and sized by how much ransom they carry, and the moving light fades with the share of ransom. The selected ones are mostly other people’s money: ${fmt(mostlyOther)} of them.`,
        'This matters for what happens next. A service that received a transfer that is 5% ransom did not receive 5% of the case; freezing or reporting the whole amount would catch innocent money.',
      ],
      finding: `The ransom was mixed with other money as it moved: by hop ${hops}, ${pct(lastShare * 100, 100)} of the bitcoin moving on the trail was ransom, the rest came from ${fmt(other)} other addresses.`,
      figures: [
        { value: pct((byHop[0]?.share ?? 0) * 100, 100), label: 'ransom at hop 1' },
        { value: pct(lastShare * 100, 100), label: `ransom at hop ${hops}` },
        { value: fmt(other), label: 'addresses adding other money' },
        { value: btc(byHop.reduce((s, h) => s + h.ransom, 0) / Math.max(1, byHop.length)), label: 'ransom moving per hop, on average' },
      ],
      series: {
        title: 'Share of the money that is ransom, by hop',
        unit: '%',
        points: byHop.map((h) => ({ label: String(h.hop), value: Math.round(h.share * 100) })),
      },
      legend: [
        dot('Transfer, all ransom', SHARE_RAMP[SHARE_RAMP.length - 1]!),
        dot('Transfer, half ransom', SHARE_RAMP[2]!),
        dot('Transfer, no ransom', SHARE_RAMP[0]!),
        dot('Ransom wallet', COLORS.ransom),
        dot('Address on the trail', COLORS.payer),
        dot('Other money mixed in', COLORS.other),
        line('Money moving, brighter where more is ransom', COLORS.ransom),
      ],
      fx: {
        flow: { color: COLORS.ransom, speed: 0.35 },
        halo: [
          { ids: trailIds(g).all, strength: 0.2 },
          { ids: g.transferRows.filter((t) => t.share >= 0.5).map((t) => t.id), strength: 1 },
        ],
        ripple: { ids: trailIds(g).ransom, color: COLORS.ransom },
        hud: trailIds(g).ransom,
        callouts: mixingCallouts(g),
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
      label: 'Show the trail for',
      value: String(hops),
      // More or fewer hops of the same trail: the nodes that stay keep their places, so the
      // canvas changes in place.
      redraws: false,
      options: Array.from({ length: MAX_HOPS }, (_, i) => ({ value: String(i + 1), label: `${i + 1} ${i === 0 ? 'hop' : 'hops'}` })),
    },
  ];
}

/** The transfer carrying the most ransom, and the largest one that is mostly someone else's money. */
function mixingCallouts(g: ReturnType<typeof markedTrail>): Callout[] {
  const plain = g.transfers.filter((t) => !t.service && t.hop > 0);
  const most = plain.reduce<(typeof plain)[number] | undefined>((a, t) => (!a || t.ransomBtc > a.ransomBtc ? t : a), undefined);
  const other = plain.filter((t) => t.share < 0.5).reduce<(typeof plain)[number] | undefined>((a, t) => (!a || t.inBtc - t.ransomBtc > a.inBtc - a.ransomBtc ? t : a), undefined);
  const out: Callout[] = [];
  if (most) out.push({ id: tid(most.tx), title: 'Most ransom in one transfer', lines: [`${btc(most.ransomBtc)} of ${btc(most.inBtc)}`, `hop ${most.hop}`], tone: 'ransom' });
  if (other && other !== most) out.push({ id: tid(other.tx), title: 'Mostly other money', lines: [`${pct(other.ransomBtc, other.inBtc)} ransom of ${btc(other.inBtc)}`, `hop ${other.hop}`], tone: 'money' });
  return out;
}
