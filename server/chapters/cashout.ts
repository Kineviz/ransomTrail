import { RANSOM_WALLETS } from '../sql';
import { loadCase, paymentsQuery, trailQuery } from './case';
import type { Playback } from '../canvas';
import type { Chapter, ChapterBody } from './chapter';
import { btc, COLORS, day, daysBetween, dot, flowLayout, fmt, line, sizeByWeight, tid, time, trailGraph, trailIds, trailSets, txEvidence, walletName } from './common';

/**
 * The cash-out. After weeks untouched, the wallets were emptied in six transfers within an hour.
 * Played back minute by minute.
 */
export const cashout: Chapter = {
  id: 'cashout',
  title: 'The cash-out',
  question: 'When did the money move, and how?',
  features: ['Timeline by the minute', 'Playback', 'Edge width by amount'],
  defaults: {},
  queries: () => [paymentsQuery(), trailQuery()],
  logLine: (b) => b.finding,

  async open(ctx, state) {
    state.play = 'paused';
    const c = await loadCase(ctx);
    const g = trailGraph(c, 0, (t) => ({ caption: time(t.ts) }));
    const { canvas } = ctx;
    const sets = trailSets(g);
    await canvas.draw(sets.nodes, sets.edges);
    await canvas.run('data_style', {
      categories: { Wallet: { color: COLORS.payer }, Transfer: { color: COLORS.transfer, size: 1.9 } },
      relationships: {
        SPENT: { color: COLORS.ransom, widthBy: { property: 'btc', minWidth: 0.8, maxWidth: 4 } },
        PAID: { color: COLORS.edge, widthBy: { property: 'btc', minWidth: 0.8, maxWidth: 4 } },
      },
      captions: [{ category: 'Wallet', property: 'name' }, { category: 'Transfer', property: 'caption' }],
      layout: flowLayout([...g.wallets, ...g.transferRows]),
    });
    await sizeByWeight(canvas, { Wallet: [1.3, 2.7] });
    await canvas.run('data_style', { overrides: { nodes: Object.fromEntries(RANSOM_WALLETS.map((w) => [`W:${w}`, { color: COLORS.ransom, size: 2.8 }])) } });
    await canvas.run('setTimeline', { property: 'ts', target: 'edge', granularity: 'minute' });

    const sweeps = g.transfers;
    const first = sweeps.reduce((a, t) => (t.ts < a.ts ? t : a));
    const lastSweep = sweeps.reduce((a, t) => (t.ts > a.ts ? t : a));
    const minutes = Math.round((Date.parse(lastSweep.ts) - Date.parse(first.ts)) / 60_000);
    const inputs = sweeps.reduce((s, t) => s + t.ins.reduce((n, i) => n + i.inputs, 0), 0);
    const moved = sweeps.reduce((s, t) => s + t.inBtc, 0);
    const outputs = new Set(sweeps.flatMap((t) => t.outs.map((o) => o.address))).size;
    const outbreak = c.payments[0]!.ts;
    const before = c.payments.filter((p) => p.ts < first.ts);
    const after = c.payments.filter((p) => p.ts > lastSweep.ts);
    const together = sweeps.filter((t) => new Set(t.ins.map((i) => i.address)).size > 1).length;

    // The balance of the three wallets at the end of each week: paid in, less what was swept out.
    const events = [...c.payments.map((p) => ({ ts: p.ts, value: p.btc })), ...sweeps.map((t) => ({ ts: t.ts, value: -t.inBtc }))].sort((a, b) => a.ts.localeCompare(b.ts));
    const points: { label: string; value: number; highlight?: boolean }[] = [];
    let balance = 0;
    let i = 0;
    for (let w = Date.parse('2017-05-15T00:00:00Z'); w <= Date.parse('2017-08-14T00:00:00Z'); w += 7 * 86_400_000) {
      while (i < events.length && Date.parse(events[i]!.ts) < w) balance += events[i++]!.value;
      const d = new Date(w - 86_400_000);
      points.push({ label: `${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}`, value: Math.max(0, Math.round(balance * 100) / 100), highlight: w > Date.parse(first.ts) });
    }

    return {
      story: [
        `For ${fmt(daysBetween(outbreak, first.ts))} days after the outbreak, while ${fmt(before.length)} payments piled up, not one bitcoin left the wallets. Then on ${day(first.ts)} they were emptied in ${fmt(sweeps.length)} transfers within ${fmt(minutes)} minutes.`,
        `Each transfer gathered dozens of payments into one or two new addresses: ${fmt(inputs)} payments in all. Gathering many small amounts into a few is called consolidation, and a long quiet spell followed by a sudden burst is one of the patterns monitoring systems flag.`,
        together
          ? `${fmt(together)} of the transfers spent from more than one ransom wallet at once, so one person held the keys to them all.`
          : 'Each transfer spent from one ransom wallet only.',
        after.length ? `Payments still came in afterwards: ${fmt(after.length)} more, ${btc(after.reduce((s, p) => s + p.btc, 0), 3)}, by ${day(after[after.length - 1]!.ts)}.` : '',
        'Play the timeline to see the transfers go out minute by minute. The moving light is the ransom leaving the wallets.',
      ].filter(Boolean),
      finding: `On ${day(first.ts)}, between ${time(first.ts)} and ${time(lastSweep.ts)}, the wallets were emptied in ${fmt(sweeps.length)} transfers that gathered ${fmt(inputs)} payments, ${btc(moved)}, into ${fmt(outputs)} new addresses.`,
      figures: [
        { value: fmt(daysBetween(outbreak, first.ts)), label: 'days from outbreak to cash-out' },
        { value: `${fmt(minutes)} min`, label: 'to empty all three wallets' },
        { value: fmt(inputs), label: 'payments gathered' },
        { value: btc(moved), label: 'moved out' },
      ],
      series: { title: 'Bitcoin in the three wallets, end of each week', unit: 'BTC', points },
      evidence: sweeps.map((t, n) => txEvidence(`Cash-out ${n + 1}`, t.tx, `${time(t.ts)}, ${fmt(t.nIn)} inputs from ${t.ins.map((x) => walletName(x.address)).join(', ')}, ${btc(t.inBtc)}`)),
      legend: [dot('Ransom wallet', COLORS.ransom), dot('Cash-out transfer', COLORS.transfer), dot('New address', COLORS.payer), line('Ransom going out', COLORS.ransom), line('Paid to a new address', COLORS.edge)],
      fx: {
        flow: { color: COLORS.ransom, speed: 0.4 },
        halo: [
          { ids: trailIds(g).all, strength: 0.45 },
          { ids: trailIds(g).ransom, strength: 1 },
        ],
        ripple: { ids: trailIds(g).ransom, color: COLORS.ransom },
        hud: trailIds(g).ransom,
        // The first and the largest sweeps, or every one when there are few.
        callouts: (sweeps.length <= 3 ? sweeps : [...new Set([first, sweeps.reduce((a, t) => (t.inBtc > a.inBtc ? t : a)), lastSweep])]).map((t) => ({
          id: tid(t.tx),
          title: t === first ? 'First cash-out' : t === lastSweep ? 'Last cash-out' : 'Cash-out',
          lines: [`${time(t.ts)}, ${day(t.ts)}`, `${btc(t.inBtc)} from ${fmt(t.nIn)} payments`],
          tone: 'ransom' as const,
        })),
      },
      // A step drawn again starts still, whatever was playing before.
      controls: controls(false),
    };
  },

  async act(ctx, control, state, view) {
    if (control !== 'play') return undefined;
    const playing = state.play === 'playing';
    if (playing) await ctx.canvas.play(PLAYBACK);
    else await ctx.canvas.pause();
    return { ...view, controls: controls(playing) };
  },
};

/**
 * The hour of the cash-out in twelve seconds. It starts a few minutes before the first transfer,
 * and the last transfers, which went out at the very end, stay on screen before the next pass.
 */
const PLAYBACK: Playback = { durationMs: 12_000, lead: 0.08, holdMs: 3000 };

function controls(playing: boolean): ChapterBody['controls'] {
  return [{ kind: 'player', id: 'play', label: 'Play the cash-out', playing }];
}
