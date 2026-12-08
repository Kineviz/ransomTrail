import { MAX_HOPS, RANSOM_WALLETS } from '../sql';
import { loadCase, paymentsQuery, trailQuery } from './case';
import type { Chapter, ChapterBody } from './chapter';
import { COLORS, dot, fmt, line, short, trailIds, trailSets, wid } from './common';
import { markedTrail, styleTrail, trailScale } from './trail';

/**
 * Colors for the largest owners, in a fixed order, checked against the dark stage next to the
 * ransom red. Two of them sit close for some color vision, so the legend names each one too.
 */
const OWNER_COLORS = ['#3F8FE0', '#C58A12', '#25A86A', '#D460A3'];

/**
 * One owner, many addresses. The common-input rule over the trail: addresses spent together in
 * a transfer share an owner. Merging them shows how few hands the money passed through.
 */
export const owners: Chapter = {
  id: 'owners',
  title: 'One owner, many addresses',
  question: 'How many people does the trail really pass through?',
  features: ['Merge nodes by key', 'Color by property', 'Node halo and pulse'],
  defaults: { merge: 'apart' },
  queries: () => [paymentsQuery(), trailQuery()],
  logLine: (b) => b.finding,

  async open(ctx, state) {
    const c = await loadCase(ctx);
    const g = markedTrail(c, MAX_HOPS);
    const members = new Map<string, number>();
    for (const w of g.wallets) members.set(w.owner as string, (members.get(w.owner as string) ?? 0) + 1);
    const ranked = [...members.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
    const ransomOwner = c.trailOwner.get(RANSOM_WALLETS[0]!);
    const named = ranked.filter(([o]) => o !== ransomOwner).slice(0, OWNER_COLORS.length);
    const label = new Map<string, string>(named.map(([o], i) => [o, `Owner ${String.fromCharCode(65 + i)}`]));
    if (ransomOwner) label.set(ransomOwner, 'The ransom’s owner');
    for (const w of g.wallets) {
      w.who = label.get(w.owner as string) ?? ((members.get(w.owner as string) ?? 1) > 1 ? 'Other owners' : 'One address');
    }
    const { canvas } = ctx;
    const sets = trailSets(g);
    await canvas.draw(sets.nodes, sets.edges);
    await styleTrail(ctx, g);
    const colorMap: Record<string, string> = { 'The ransom’s owner': COLORS.ransom, 'Other owners': COLORS.payer, 'One address': COLORS.other };
    named.forEach(([o], i) => (colorMap[label.get(o)!] = OWNER_COLORS[i]!));
    await canvas.run('colorByProperty', { property: 'who', mode: 'ordinal', category: 'Wallet', colorMap });
    await canvas.run('data_style', { categories: { Transfer: { color: COLORS.transfer, size: 1 } } });
    const ids = (who: (o: string) => boolean) => g.wallets.filter((w) => who(w.owner as string)).map((w) => w.id as string);
    // The named owners' addresses drawn larger, so their colors read in a crowded trail.
    const k = trailScale(g);
    await canvas.run('data_style', { overrides: { nodes: Object.fromEntries(ids((o) => label.has(o)).map((id) => [id, { size: 2.1 * k }])) } });
    if (state.merge === 'merged') await canvas.run('mergeNodes', { category: 'Wallet', keys: ['owner'] });

    const addresses = g.wallets.length;
    const ownerCount = members.size;
    const ransomSize = ransomOwner ? members.get(ransomOwner) ?? 0 : 0;
    const allRansomTogether = new Set(RANSOM_WALLETS.map((w) => c.trailOwner.get(w))).size === 1;

    return {
      story: [
        'Every input of a transfer has to be signed with its own key, so whoever made the transfer held all of those keys. Addresses that are ever spent together therefore belong to one owner: the common-input rule, the oldest tool of blockchain analysis.',
        allRansomTogether
          ? `The cash-out spent the three ransom wallets together, so they share one owner, and ${fmt(ransomSize - RANSOM_WALLETS.length)} more addresses on the trail join them by the same rule. They are red.`
          : 'The cash-out spent each ransom wallet on its own, so by this rule alone the three wallets could belong to different people.',
        `The four largest other owners each have their own color and glow; the ransom’s own addresses pulse. Merge them to see ${fmt(addresses)} addresses become ${fmt(ownerCount)} owners.`,
        'The rule has limits. Services sign for their customers, and some wallets deliberately mix several people’s coins in one transfer (CoinJoin), so its groups are leads to check, not proof.',
      ],
      finding: `By the common-input rule the ${fmt(addresses)} addresses on the trail belong to ${fmt(ownerCount)} owners${allRansomTogether ? `; the ransom’s owner alone controls ${fmt(ransomSize)} of them` : ''}.`,
      figures: [
        { value: fmt(addresses), label: 'addresses on the trail' },
        { value: fmt(ownerCount), label: 'owners' },
        { value: fmt(ransomSize), label: 'addresses of the ransom’s owner' },
        { value: fmt(ranked.length), label: 'owners with two or more' },
      ],
      legend: [
        dot('The ransom’s owner', COLORS.ransom),
        ...named.map(([o], i) => dot(`${label.get(o)}, ${fmt(members.get(o) ?? 0)} addresses, e.g. ${short(o)}`, OWNER_COLORS[i]!)),
        dot('Other owners of two or more', COLORS.payer),
        dot('An address on its own', COLORS.other),
        dot('Transfer', COLORS.transfer),
        line('Money moving', COLORS.edge),
      ],
      fx: {
        flow: { color: COLORS.ransom, speed: 0.3 },
        halo: [
          { ids: trailIds(g).all, strength: 0.15 },
          { ids: ids((o) => label.has(o)), strength: 1 },
        ],
        breathe: ids((o) => o === ransomOwner),
        ripple: { ids: trailIds(g).ransom, color: COLORS.ransom },
        hud: trailIds(g).ransom,
        callouts: [
          ...(ransomOwner ? [{ id: wid(RANSOM_WALLETS[0]!), title: 'The ransom’s owner', lines: [`${fmt(ransomSize)} addresses on the trail`, 'spent together, so one set of keys'], tone: 'ransom' as const }] : []),
          ...named.slice(0, 1).map(([o]) => ({ id: ids((x) => x === o)[0]!, title: label.get(o)!, lines: [`${fmt(members.get(o) ?? 0)} addresses, e.g. ${short(o)}`], tone: 'plain' as const })),
        ],
      },
      controls: controls(state.merge ?? 'apart'),
    };
  },

  // Merging happens in place, in the engine; taking it back draws the addresses again.
  async act(ctx, control, state, view) {
    if (control !== 'merge' || state.merge !== 'merged') return undefined;
    await ctx.canvas.run('mergeNodes', { category: 'Wallet', keys: ['owner'] });
    return { ...view, controls: controls('merged') };
  },
};

function controls(merge: string): ChapterBody['controls'] {
  return [
    {
      kind: 'choice',
      id: 'merge',
      label: 'Addresses',
      value: merge,
      // Merged or drawn again, the canvas changes in place: the nodes that stay keep their places.
      redraws: false,
      options: [
        { value: 'apart', label: 'Each address' },
        { value: 'merged', label: 'Merge by owner' },
      ],
    },
  ];
}
