import { RANSOM_WALLETS } from '../sql';
import { loadPayments, owners, paymentsQuery } from './case';
import type { Chapter, ChapterBody } from './chapter';
import { btc, COLORS, dot, fmt, line, pct, short, walletName, wid } from './common';

/** A paying transaction with more outputs than this was paying many people at once. */
const BATCH = 10;

const BINS = [
  { label: '< 0.1', max: 0.1 },
  { label: '0.1–0.15', max: 0.15 },
  { label: '0.15–0.2', max: 0.2 },
  { label: '0.2–0.3', max: 0.3 },
  { label: '0.3–0.4', max: 0.4 },
  { label: '0.4 +', max: Infinity },
];

/**
 * Who paid. Each payer address, marked by how the payment was made, with the common-input rule
 * shown by merging addresses that paid together.
 */
export const payers: Chapter = {
  id: 'payers',
  title: 'Who paid',
  question: 'Did the victims pay from their own wallets?',
  features: ['Color by property', 'Merge nodes by key'],
  defaults: { merge: 'apart' },
  queries: () => [paymentsQuery()],
  logLine: (b) => b.finding,

  async open(ctx, state) {
    const payments = await loadPayments(ctx);
    const owner = owners(payments.map((p) => p.payers));
    const how = new Map<string, string>();
    const edges: Record<string, unknown>[] = [];
    for (const p of payments) {
      const via = p.nOut > BATCH ? 'Paid through a service' : 'Paid from own wallet';
      for (const a of p.payers) {
        if (!how.has(a) || via === 'Paid through a service') how.set(a, via);
        // Particles run only along payments made through a service: the leads.
        edges.push({ from: `P:${a}`, to: wid(p.wallet), btc: p.btc / p.payers.length, ts: p.ts, tx: p.tx, flow: via === 'Paid through a service' ? 1 : 0 });
      }
    }
    const addresses = [...how.keys()];
    const payerRows = addresses.map((a) => ({
      id: `P:${a}`,
      name: short(a),
      address: a,
      how: how.get(a),
      owner: owner.get(a),
      caption: '',
    }));
    const wallets = RANSOM_WALLETS.map((w) => ({ id: wid(w), name: walletName(w), address: w, how: 'Ransom wallet' }));

    const { canvas } = ctx;
    await canvas.draw(
      [
        { category: 'Wallet', rows: wallets, label: 'name' },
        { category: 'Payer', rows: payerRows, label: 'name' },
      ],
      [{ relationship: 'PAID_RANSOM', rows: edges, sourceCategory: 'Payer', targetCategory: 'Wallet' }],
    );
    await canvas.run('data_style', {
      categories: { Wallet: { color: COLORS.ransom, size: 3.6 }, Payer: { size: 0.7 } },
      relationships: { PAID_RANSOM: { color: COLORS.edge, widthBy: { property: 'btc', minWidth: 0.4, maxWidth: 2 } } },
      captions: [{ category: 'Wallet', property: 'name' }, { category: 'Payer', property: 'caption' }],
    });
    await canvas.run('colorByProperty', {
      property: 'how',
      mode: 'ordinal',
      category: 'Payer',
      colorMap: { 'Paid through a service': COLORS.viaService, 'Paid from own wallet': COLORS.payer },
    });
    const leads = payerRows.filter((p) => p.how === 'Paid through a service').map((p) => p.id);
    await canvas.run('data_style', { overrides: { nodes: Object.fromEntries(leads.map((id) => [id, { size: 1.3 }])) } });
    if (state.merge === 'merged') await canvas.run('mergeNodes', { category: 'Payer', keys: ['owner'] });

    const viaService = payments.filter((p) => p.nOut > BATCH);
    const ownerCount = new Set(addresses.map((a) => owner.get(a))).size;
    const joint = payments.filter((p) => p.payers.length > 1).length;
    const sorted = payments.map((p) => p.btc).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const counts = BINS.map(() => 0);
    for (const p of payments) counts[BINS.findIndex((b) => p.btc < b.max)]!++;
    const top = counts.indexOf(Math.max(...counts));

    return {
      story: [
        `The middle payment was ${btc(median, 3)}, close to $300 at the price of bitcoin in mid-May 2017. Most victims paid what the note asked and no more.`,
        `A paying transaction with more than ${BATCH} outputs was paying many people at once. That is how exchanges and brokers send their customers’ withdrawals, so these victims most likely bought bitcoin and had the service send it straight on. They are teal, and their payments carry the moving light.`,
        `Services like these keep records of their customers, so a payment through one is a lead. The ransom wallets never needed to know who paid; the service did.`,
        `${fmt(joint)} payments were signed with several addresses at once. Whoever signs a transaction holds the keys to all of its inputs, so those addresses belong to one payer: this is the common-input rule. Merge them to see ${fmt(addresses.length)} addresses become ${fmt(ownerCount)} payers.`,
      ],
      finding: `${fmt(viaService.length)} of ${fmt(payments.length)} payments (${pct(viaService.length, payments.length)}) came through services paying many customers at once, a lead to who paid. By the common-input rule, ${fmt(addresses.length)} paying addresses belong to ${fmt(ownerCount)} payers.`,
      figures: [
        { value: fmt(addresses.length), label: 'paying addresses' },
        { value: fmt(ownerCount), label: 'payers, by the common-input rule' },
        { value: fmt(viaService.length), label: 'payments through a service' },
        { value: btc(median, 3), label: 'middle payment' },
      ],
      series: {
        title: 'Payments by size, in BTC',
        unit: 'payments',
        points: BINS.map((b, i) => ({ label: b.label, value: counts[i]!, highlight: i === top })),
      },
      legend: [dot('Ransom wallet', COLORS.ransom), dot('Paid through a service', COLORS.viaService), dot('Paid from own wallet', COLORS.payer), line('Payment through a service', COLORS.viaService), line('Payment', COLORS.edge)],
      fx: {
        flow: { color: COLORS.viaService, speed: 0.3 },
        halo: [
          { ids: payerRows.map((p) => p.id), strength: 0.1 },
          { ids: leads, strength: 0.7 },
          { ids: wallets.map((w) => w.id), strength: 1 },
        ],
        ripple: { ids: leads, color: COLORS.viaService },
        hud: wallets.map((w) => w.id),
        callouts: wallets.map((w) => {
          const mine = payments.filter((p) => p.wallet === w.address);
          const through = mine.filter((p) => p.nOut > BATCH).length;
          return { id: w.id, title: w.name, lines: [`${fmt(through)} of ${fmt(mine.length)} payments through a service`], tone: 'ransom' as const };
        }),
      },
      controls: controls(state.merge ?? 'apart'),
    };
  },

  // Merging happens in place, in the engine; taking it back draws the addresses again.
  async act(ctx, control, state, view) {
    if (control !== 'merge' || state.merge !== 'merged') return undefined;
    await ctx.canvas.run('mergeNodes', { category: 'Payer', keys: ['owner'] });
    return { ...view, controls: controls('merged') };
  },
};

function controls(merge: string): ChapterBody['controls'] {
  return [
    {
      kind: 'choice',
      id: 'merge',
      label: 'Paying addresses',
      value: merge,
      // Merged or drawn again, the canvas changes in place: the nodes that stay keep their places.
      redraws: false,
      options: [
        { value: 'apart', label: 'Each address' },
        { value: 'merged', label: 'Merge by payer' },
      ],
    },
  ];
}
