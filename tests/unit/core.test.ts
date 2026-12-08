import { describe, expect, it } from 'vitest';
import { Investigation } from '../../server/investigation';
import type { Canvas } from '../../server/canvas';
import { paymentEdges } from '../../server/chapters/alert';
import { buildCase, outcome, owners, type Payment } from '../../server/chapters/case';
import { btc, short, trailGraph, weekly } from '../../server/chapters/common';
import { CHAPTERS, chapterById } from '../../server/chapters';
import { moneyPath } from '../../server/chapters/services';
import { RANSOM_WALLETS } from '../../server/sql';

const [W1, W2] = RANSOM_WALLETS as [string, string, string];

/** A tiny ledger: two ransom payments, a cash-out, one hop mixed with outside money, a service. */
function tinyCase() {
  const payments: Payment[] = [
    { tx: 'p1', ts: '2017-05-12T10:00:00Z', wallet: W1, btc: 1, nOut: 2, payers: ['victimA'] },
    { tx: 'p2', ts: '2017-05-13T10:00:00Z', wallet: W2, btc: 1, nOut: 40, payers: ['exchange1', 'exchange2'] },
  ];
  const rows = [
    { kind: 'tx', hop: 0, tx: 'sweep', ts: '2017-08-03T04:00:00Z', n_in: 2, n_out: 1, service: false },
    { kind: 'in', tx: 'sweep', address: W1, btc: 1, inputs: 1 },
    { kind: 'in', tx: 'sweep', address: W2, btc: 1, inputs: 1 },
    { kind: 'out', tx: 'sweep', address: 'mid', btc: 2, spent: true },
    { kind: 'tx', hop: 1, tx: 'mix', ts: '2017-08-03T05:00:00Z', n_in: 2, n_out: 2, service: false },
    { kind: 'in', tx: 'mix', address: 'mid', btc: 2, inputs: 1 },
    { kind: 'in', tx: 'mix', address: 'outsider', btc: 2, inputs: 1 },
    { kind: 'out', tx: 'mix', address: 'next', btc: 3, spent: true },
    { kind: 'out', tx: 'mix', address: 'change', btc: 1, spent: false },
    { kind: 'tx', hop: 2, tx: 'svc', ts: '2017-08-04T00:00:00Z', n_in: 300, n_out: 2, service: true },
    { kind: 'in', tx: 'svc', address: 'next', btc: 3, inputs: 1 },
  ];
  return buildCase(payments, rows);
}

describe('the common-input rule', () => {
  it('joins addresses spent together, across transactions', () => {
    const o = owners([['a', 'b'], ['c'], ['b', 'd'], ['e', 'c']]);
    expect(o.get('a')).toBe(o.get('d'));
    expect(o.get('c')).toBe(o.get('e'));
    expect(o.get('a')).not.toBe(o.get('c'));
    expect(o.get('d')).toBe('a');
  });
});

describe('the haircut', () => {
  it('passes on the ransom share of what went in', () => {
    const c = tinyCase();
    expect(c.byTx.get('sweep')!.share).toBe(1);
    expect(c.byTx.get('mix')!.share).toBeCloseTo(0.5);
    expect(c.byTx.get('svc')!.ransomBtc).toBeCloseTo(1.5);
    const out = outcome(c);
    expect(out.paid).toBe(2);
    expect(out.intoServices).toBeCloseTo(1.5);
    expect(out.unspent).toBeCloseTo(0.5);
  });
  it('groups the ransom wallets by the cash-out', () => {
    const c = tinyCase();
    expect(c.trailOwner.get(W1)).toBe(c.trailOwner.get(W2));
    expect(c.payerOwner.get('exchange1')).toBe(c.payerOwner.get('exchange2'));
  });
});

describe('payment edges', () => {
  it('draws one edge per payer and wallet, with the total and the first payment', () => {
    const payments: Payment[] = [
      { tx: 'p2', ts: '2017-05-14T10:00:00Z', wallet: W1, btc: 0.5, nOut: 2, payers: ['a'] },
      { tx: 'p1', ts: '2017-05-12T10:00:00Z', wallet: W1, btc: 1, nOut: 2, payers: ['b'] },
      { tx: 'p3', ts: '2017-05-13T10:00:00Z', wallet: W2, btc: 2, nOut: 2, payers: ['a'] },
    ];
    // a and b were spent together, so they are one payer.
    const edges = paymentEdges(payments, owners([['a', 'b']]));
    expect(edges).toHaveLength(2);
    const toW1 = edges.find((e) => e.to === `W:${W1}`)!;
    expect(toW1).toMatchObject({ from: 'P:a', btc: 1.5, payments: 2, ts: '2017-05-12T10:00:00Z', tx: 'p1' });
    expect(edges.find((e) => e.to === `W:${W2}`)).toMatchObject({ from: 'P:a', btc: 2, payments: 1 });
  });
});

describe('the trail graph', () => {
  it('marks outside money and finds the chain to a service', () => {
    const c = tinyCase();
    const g = trailGraph(c, 8);
    expect(g.wallets.find((w) => w.address === 'outsider')?.role).toBe('Other money mixed in');
    expect(g.transferRows.find((t) => t.tx === 'svc')?.role).toBe('Service');
    // The service's outputs are not followed: the trail stops there.
    expect(g.paid.some((e) => e.from === 'T:svc')).toBe(false);
    const path = moneyPath(g, 'T:svc');
    expect(path[path.length - 1]).toBe('T:svc');
    expect(path.filter((id) => id.startsWith('T:'))).toEqual(['T:sweep', 'T:mix', 'T:svc']);
    expect(moneyPath(g, 'W:nowhere')).toEqual([]);
  });
  it('runs money along edges by their share of ransom', () => {
    const g = trailGraph(tinyCase(), 8);
    const flowOut = (tx: string) => g.paid.find((e) => e.from === `T:${tx}`)?.flow;
    expect(flowOut('sweep')).toBe(1);
    expect(flowOut('mix')).toBe(0.5);
    expect(g.wallets.find((w) => w.address === W1)?.weight).toBe(1);
  });
  it('stops at the hop asked for', () => {
    expect(trailGraph(tinyCase(), 0).transfers.map((t) => t.tx)).toEqual(['sweep']);
  });
});

describe('formatting', () => {
  it('shortens hashes and formats bitcoin', () => {
    expect(short('12t9YDPgwueZ9NyMgw519p7AA8isjr6SMw')).toBe('12t9YD…6SMw');
    expect(short('mid')).toBe('mid');
    expect(btc(52.0169)).toBe('52.02 BTC');
  });
  it('buckets values by week', () => {
    const s = weekly('t', 'BTC', [{ ts: '2017-05-12T00:00:00Z', value: 1 }, { ts: '2017-05-16T00:00:00Z', value: 2 }], '2017-05-08', '2017-05-22');
    expect(s.points.map((p) => p.value)).toEqual([1, 2]);
    expect(s.points[0]!.label).toBe('8 May');
  });
});

describe('steps', () => {
  it('have unique ids and can be found by id', () => {
    const ids = CHAPTERS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(chapterById(id)?.id).toBe(id);
  });
});

describe('Investigation', () => {
  it('accepts only project ids and starts with an empty case log', () => {
    const a = new Investigation({} as Canvas);
    expect(() => a.setProject('my project; drop')).toThrow(/project id/);
    a.setProject('spanner-2026-11');
    expect(a.projectId).toBe('spanner-2026-11');
    expect(a.info().log).toEqual({});
  });
});
