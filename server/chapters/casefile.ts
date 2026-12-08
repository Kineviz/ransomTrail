import { MAX_HOPS, RANSOM_WALLETS } from '../sql';
import { loadCase, outcome, paymentsQuery, trailQuery } from './case';
import type { Chapter } from './chapter';
import { addressEvidence, btc, COLORS, day, dot, flowLayout, fmt, HOP_RAMP, line, tid, time, trailGraph, txEvidence, walletName, wid } from './common';
import { moneyPath, rankedServices } from './services';

/**
 * The case file. Only what a report needs: the three wallets, the cash-out, and the chains of
 * transfers to the services that took the most ransom, tagged as evidence on the canvas.
 */
export const casefile: Chapter = {
  id: 'casefile',
  title: 'The case file',
  question: 'What goes in the report?',
  features: ['Tag nodes', 'Select nodes', 'Layered layout'],
  defaults: {},
  queries: () => [paymentsQuery(), trailQuery()],
  logLine: () => 'Case file written: three wallets, six cash-out transfers and the chains to the three largest services.',

  async open(ctx) {
    const c = await loadCase(ctx);
    const full = trailGraph(c, MAX_HOPS);
    const top = rankedServices(c).slice(0, 3);
    const keep = new Set<string>(RANSOM_WALLETS.map(wid));
    for (const t of c.transfers.filter((t) => t.hop === 0)) keep.add(tid(t.tx));
    const paths = top.map((t) => moneyPath(full, tid(t.tx)));
    for (const p of paths) for (const id of p) keep.add(id);

    const wallets = full.wallets.filter((w) => keep.has(w.id as string)).map((w) => ({ ...w, part: w.role === 'Ransom wallet' ? 'Ransom wallet' : 'On a chain' }));
    const transfers = full.transferRows
      .filter((t) => keep.has(t.id))
      .map((t) => ({
        ...t,
        part: t.role === 'Service' ? 'Service' : t.role === 'Cash-out' ? 'Cash-out' : 'On a chain',
        caption: t.role === 'Service' ? `#${top.findIndex((s) => tid(s.tx) === t.id) + 1} service` : t.role === 'Cash-out' ? time(t.ts) : '',
      }));
    const spent = full.spent.filter((e) => keep.has(e.from as string) && keep.has(e.to as string)).map((e) => ({ ...e, flow: 1 }));
    const paid = full.paid.filter((e) => keep.has(e.from as string) && keep.has(e.to as string)).map((e) => ({ ...e, flow: 1 }));

    const { canvas } = ctx;
    await canvas.draw(
      [
        { category: 'Wallet', rows: wallets, label: 'name' },
        { category: 'Transfer', rows: transfers, label: 'name' },
      ],
      [
        { relationship: 'SPENT', rows: spent, sourceCategory: 'Wallet', targetCategory: 'Transfer' },
        { relationship: 'PAID', rows: paid, sourceCategory: 'Transfer', targetCategory: 'Wallet' },
      ],
    );
    await canvas.run('data_style', {
      categories: { Wallet: { size: 2.1 }, Transfer: { size: 2.4 } },
      relationships: {
        SPENT: { color: COLORS.edge, widthBy: { property: 'btc', minWidth: 0.6, maxWidth: 4 } },
        PAID: { color: COLORS.edge, widthBy: { property: 'btc', minWidth: 0.6, maxWidth: 4 } },
      },
      captions: [{ category: 'Wallet', property: 'caption' }, { category: 'Transfer', property: 'caption' }],
      layout: flowLayout([...wallets, ...transfers]),
    });
    await canvas.run('colorByProperty', {
      property: 'part',
      mode: 'ordinal',
      colorMap: { 'Ransom wallet': COLORS.ransom, 'Cash-out': COLORS.ransom, Service: COLORS.service, 'On a chain': HOP_RAMP[3]! },
    });
    await canvas.run('data_style', {
      overrides: { nodes: Object.fromEntries([...RANSOM_WALLETS.map((w) => [wid(w), { size: 3 }]), ...top.map((t) => [tid(t.tx), { size: 3.6 }])]) },
    });
    // Mark the evidence on the canvas itself, so an export of the graph carries it.
    const evidenceIds = [...RANSOM_WALLETS.map(wid), ...c.transfers.filter((t) => t.hop === 0).map((t) => tid(t.tx)), ...top.map((t) => tid(t.tx))];
    await canvas.try('tagNodes', { filter: { ids: evidenceIds }, key: 'evidence', value: true });
    await canvas.try('selectNodes', { filter: { ids: evidenceIds } });

    const out = outcome(c);
    const sweeps = c.transfers.filter((t) => t.hop === 0);
    const first = c.payments[0]!;
    return {
      story: [
        `Between ${day(first.ts)} and ${day(c.payments[c.payments.length - 1]!.ts)}, ${fmt(c.payments.length)} payments totalling ${btc(out.paid)} were made to three bitcoin addresses named in the WannaCry ransom note.`,
        `On ${day(sweeps[0]!.ts)} the addresses were emptied in ${fmt(sweeps.length)} transfers within about an hour. Within two weeks about ${btc(out.intoServices, 1)} of the ransom, by the haircut estimate, reached ${fmt(rankedServices(c).length)} services that pool customer deposits; about ${btc(out.unspent, 1)} sat unspent.`,
        'The canvas keeps only the evidence: the wallets, the cash-out and the shortest chains to the three services that took the most. The selected nodes are tagged as evidence. Each item below opens on a public block explorer.',
        'Next steps an investigator would take: send the services a legal request for the account holders behind these deposits, and ask exchanges to watch the addresses still holding ransom.',
      ],
      finding: `Paid in: ${btc(out.paid)} in ${fmt(c.payments.length)} payments. Moved out: ${day(sweeps[0]!.ts)}, ${fmt(sweeps.length)} transfers. Reached services: about ${btc(out.intoServices, 1)}. Still unspent: about ${btc(out.unspent, 1)}.`,
      figures: [
        { value: btc(out.paid), label: 'ransom paid' },
        { value: btc(out.intoServices, 1), label: 'reached services' },
        { value: btc(out.unspent, 1), label: 'still unspent' },
        { value: fmt(evidenceIds.length), label: 'items of evidence' },
      ],
      evidence: [
        ...RANSOM_WALLETS.map((w) => addressEvidence(walletName(w), w, `${btc(c.payments.filter((p) => p.wallet === w).reduce((s, p) => s + p.btc, 0))} from ${fmt(c.payments.filter((p) => p.wallet === w).length)} payments`)),
        ...sweeps.map((t, i) => txEvidence(`Cash-out ${i + 1}`, t.tx, `${day(t.ts)}, ${time(t.ts)}: ${btc(t.inBtc)}`)),
        ...top.map((t, i) => txEvidence(`Service deposit #${i + 1}`, t.tx, `${day(t.ts)}: about ${btc(t.ransomBtc, 2)} of ransom, ${fmt(paths[i]!.filter((id) => id.startsWith('T:')).length - 1)} hops out`)),
      ],
      legend: [dot('Ransom wallet', COLORS.ransom), dot('Cash-out', COLORS.ransom), dot('Service', COLORS.service), dot('On a chain to a service', HOP_RAMP[3]!), line('Route to a service', '#FFD166'), line('Money moving', COLORS.ransom)],
      fx: {
        flow: { color: COLORS.ransom, speed: 0.4 },
        halo: [
          { ids: [...keep], strength: 0.4 },
          { ids: evidenceIds, strength: 1 },
        ],
        ripple: { ids: top.map((t) => tid(t.tx)), color: COLORS.service },
        // The chain to each service lit as a route; nothing fades, as every node here is evidence.
        routes: { paths: paths.filter((p) => p.length > 1), color: '#FFD166', fade: false },
        hud: evidenceIds,
        callouts: [
          { id: wid(RANSOM_WALLETS[0]!), title: 'Ransom wallets', lines: [`${btc(out.paid)} paid in`, `${fmt(c.payments.length)} payments`], tone: 'ransom' as const },
          ...top.map((t, i) => ({
            id: tid(t.tx),
            title: `Service #${i + 1}`,
            lines: [`about ${btc(t.ransomBtc, 2)} of ransom`, `${day(t.ts)}, ${fmt(paths[i]!.filter((id) => id.startsWith('T:')).length - 1)} hops out`],
            tone: 'service' as const,
          })),
        ],
      },
      controls: [],
    };
  },
};
