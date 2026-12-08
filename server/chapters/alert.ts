import { RANSOM_WALLETS } from '../sql';
import { loadPayments, owners, type Payment, paymentsQuery } from './case';
import type { Playback } from '../canvas';
import type { Chapter, ChapterBody } from './chapter';
import { btc, COLORS, day, dot, fmt, line, short, sizeByWeight, walletName, weekly, weight, wid } from './common';

/**
 * The alert. Three addresses from the ransom note, and every payment the public ledger shows
 * going into them, played back day by day.
 */
export const alert: Chapter = {
  id: 'alert',
  title: 'The alert',
  question: 'Who paid the three addresses on the ransom note?',
  features: ['Timeline playback', 'Fold leaves into their hub', 'Edge width by amount'],
  defaults: { fold: 'open' },
  queries: () => [paymentsQuery()],
  logLine: (b) => b.finding,

  async open(ctx, state) {
    state.play = 'paused';
    const payments = await loadPayments(ctx);
    const owner = owners(payments.map((p) => p.payers));
    const edges = paymentEdges(payments, owner);
    const payerIds = new Set(edges.map((e) => e.from.slice(2)));
    const paidBy = new Map<string, number>();
    const firstPaid = new Map<string, string>();
    for (const e of edges) {
      paidBy.set(e.from, (paidBy.get(e.from) ?? 0) + e.btc);
      if (!firstPaid.has(e.from) || e.ts < firstPaid.get(e.from)!) firstPaid.set(e.from, e.ts);
    }
    // Each payer carries the time of its first payment, so playback brings payers in as they pay.
    const payers = [...payerIds].map((id) => ({ id: `P:${id}`, name: short(id), address: id, role: 'Payer', caption: '', weight: weight(paidBy.get(`P:${id}`) ?? 0), ts: firstPaid.get(`P:${id}`) }));
    const wallets = RANSOM_WALLETS.map((w) => ({
      id: wid(w),
      name: walletName(w),
      address: w,
      role: 'Ransom wallet',
      btc: payments.filter((p) => p.wallet === w).reduce((s, p) => s + p.btc, 0),
    }));
    const { canvas } = ctx;
    await canvas.draw(
      [
        { category: 'Wallet', rows: wallets, label: 'name' },
        { category: 'Payer', rows: payers, label: 'name' },
      ],
      [{ relationship: 'PAID_RANSOM', rows: edges, sourceCategory: 'Payer', targetCategory: 'Wallet' }],
    );
    await canvas.run('data_style', {
      categories: { Wallet: { color: COLORS.ransom, size: 3.6 }, Payer: { color: COLORS.payer } },
      relationships: { PAID_RANSOM: { color: COLORS.edge, widthBy: { property: 'btc', minWidth: 0.8, maxWidth: 2.8 } } },
      captions: [{ category: 'Wallet', property: 'name' }, { category: 'Payer', property: 'caption' }],
    });
    await sizeByWeight(canvas, { Payer: [0.7, 1.6] });
    // The time bar reads the payers, not the payments: filtering edges alone would leave every payer
    // on screen, and the graph would look the same all through playback. Wallets have no date, so
    // they stay.
    await canvas.run('setTimeline', { property: 'ts', target: 'node', categories: ['Payer'], granularity: 'day' });
    if (state.fold === 'folded') await canvas.try('collapseLeaves', { direction: 'in', min: 2, animate: false });

    const total = payments.reduce((s, p) => s + p.btc, 0);
    const first = payments[0]!;
    const last = payments[payments.length - 1]!;
    const firstWeek = payments.filter((p) => Date.parse(p.ts) < Date.parse(first.ts) + 7 * 86_400_000).length;
    return {
      story: [
        'On 12 May 2017 the WannaCry ransomware locked more than 200,000 computers in about 150 countries, hospitals of the UK’s National Health Service among them. Each locked screen asked for $300 in bitcoin, rising to $600 after three days, paid to one of three addresses.',
        'Bitcoin’s ledger is public: every payment those addresses received is in it, and in Google’s copy of it in BigQuery. This case starts where an alert would: three addresses, and everyone who paid them.',
        `Many unrelated senders paying one receiver is called fan-in. Play the timeline to watch the payments arrive: ${fmt(firstWeek)} of the ${fmt(payments.length)} came in the first week.`,
      ],
      finding: `${fmt(payments.length)} payments, ${btc(total)} in all, went into the three wallets between ${day(first.ts)} and ${day(last.ts)}.`,
      figures: [
        { value: fmt(payments.length), label: 'payments' },
        { value: btc(total), label: 'paid in' },
        { value: fmt(payers.length), label: 'payers' },
        { value: fmt(firstWeek), label: 'in the first week' },
      ],
      series: weekly('Bitcoin paid in, by week', 'BTC', payments.map((p) => ({ ts: p.ts, value: p.btc })), '2017-05-08', '2017-08-14'),
      legend: [dot('Ransom wallet', COLORS.ransom), dot('Payer, larger for more paid', COLORS.payer), line('Payment, wider for more bitcoin', COLORS.ransom)],
      fx: {
        flow: { color: COLORS.ransom, speed: 0.3 },
        halo: [
          { ids: payers.map((p) => p.id), strength: 0.35 },
          { ids: wallets.map((w) => w.id), strength: 1 },
        ],
        ripple: { ids: wallets.map((w) => w.id), color: COLORS.ransom },
        hud: wallets.map((w) => w.id),
        callouts: wallets.map((w) => {
          const mine = payments.filter((p) => p.wallet === w.address);
          return { id: w.id, title: w.name, lines: [`${fmt(mine.length)} payments, ${btc(w.btc)}`, mine[0] ? `first on ${day(mine[0].ts)}` : 'no payments'], tone: 'ransom' as const };
        }),
      },
      controls: controls(state.fold ?? 'open', false),
    };
  },

  async act(ctx, control, state, view) {
    const { canvas } = ctx;
    // Playback brings payers in one by one and folding hides them in their wallets: the two would
    // fight over the same payers, so each one ends the other first.
    if (control === 'play') {
      const playing = state.play === 'playing';
      if (playing) {
        if (state.fold === 'folded') {
          state.fold = 'open';
          await canvas.try('expandCollections', {});
        }
        await canvas.play(PLAYBACK);
      } else await canvas.pause();
      return { ...view, controls: controls(state.fold ?? 'open', playing) };
    }
    if (control === 'fold') {
      if (state.fold === 'folded') {
        if (state.play === 'playing') {
          state.play = 'paused';
          await canvas.pause();
        }
        // Every payer back on screen before folding, whatever point playback had reached.
        await canvas.run('setTimeline', { range: null });
        await canvas.run('collapseLeaves', { direction: 'in', min: 2 });
      } else await canvas.try('expandCollections', {});
      return { ...view, controls: controls(state.fold ?? 'open', state.play === 'playing') };
    }
    return undefined;
  },
};

/**
 * One edge per payer and wallet, however many times that payer paid it. Several edges between the
 * same two nodes would overlap on the canvas anyway, and when the payers are folded into their
 * wallets the engine replaces them with aggregated edges it does not draw, so a payer who paid
 * twice would be left without any line. The edge carries the total, the number of payments and
 * the first payment's time and transaction, which the timeline plays back.
 */
export function paymentEdges(payments: Payment[], owner: Map<string, string>) {
  const byPair = new Map<string, { from: string; to: string; btc: number; payments: number; ts: string; tx: string; flow: number }>();
  for (const p of payments) {
    const who = owner.get(p.payers[0] ?? '') ?? p.payers[0] ?? p.tx;
    const from = `P:${who}`;
    const to = wid(p.wallet);
    const key = `${from}>${to}`;
    const edge = byPair.get(key);
    if (!edge) {
      byPair.set(key, { from, to, btc: p.btc, payments: 1, ts: p.ts, tx: p.tx, flow: 1 });
      continue;
    }
    edge.btc += p.btc;
    edge.payments += 1;
    if (p.ts < edge.ts) {
      edge.ts = p.ts;
      edge.tx = p.tx;
    }
  }
  return [...byPair.values()];
}

/**
 * One pass over the three months: most payments came in the first days, so a slow pass lets them
 * arrive one by one. It starts about a day before the first payment, and the last one stays on
 * screen for a few seconds before the next pass.
 */
const PLAYBACK: Playback = { durationMs: 60_000, lead: 0.015, holdMs: 3000 };

function controls(fold: string, playing: boolean): ChapterBody['controls'] {
  return [
    { kind: 'player', id: 'play', label: 'Play the payments', playing },
    {
      kind: 'choice',
      id: 'fold',
      label: 'Payers',
      value: fold,
      // The engine folds the payers in place, with its own motion: nothing to hide.
      redraws: false,
      options: [
        { value: 'open', label: 'Show each payer' },
        { value: 'folded', label: 'Fold into wallets' },
      ],
    },
  ];
}
