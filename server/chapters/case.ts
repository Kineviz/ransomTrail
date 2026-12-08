import type { Row } from '../bigquery';
import { PAYMENTS_SQL, paymentsParams, RANSOM_WALLETS, TRAIL_MEASURED_BYTES, TRAIL_SQL, trailParams } from '../sql';
import type { ChapterContext, QuerySpec } from './chapter';

export const paymentsQuery = (): QuerySpec => ({ sql: PAYMENTS_SQL, params: paymentsParams() });
export const trailQuery = (): QuerySpec => ({ sql: TRAIL_SQL, params: trailParams(), measuredBytes: TRAIL_MEASURED_BYTES });

export interface Payment {
  tx: string;
  ts: string;
  wallet: string;
  btc: number;
  nOut: number;
  payers: string[];
}

export interface Transfer {
  tx: string;
  hop: number;
  ts: string;
  nIn: number;
  nOut: number;
  /** Pools or pays out many people's money: the trail stops here. */
  service: boolean;
  ins: { address: string; btc: number; inputs: number }[];
  outs: { address: string; btc: number; spent: boolean }[];
  inBtc: number;
  /** Bitcoin of the ransom in this transfer, by the haircut method. */
  ransomBtc: number;
  /** Share of the transfer that is ransom, 0 to 1. */
  share: number;
}

export interface CaseData {
  payments: Payment[];
  transfers: Transfer[];
  byTx: Map<string, Transfer>;
  /** Payer addresses grouped by the common-input rule: addresses spent together share an owner. */
  payerOwner: Map<string, string>;
  /** The same rule over the addresses on the trail. */
  trailOwner: Map<string, string>;
  /** Hop at which each address on the trail first received money from it. */
  addressHop: Map<string, number>;
}

const num = (v: unknown) => Number(v ?? 0) || 0;

/** Read the two answers the case is built from (each from the cache after the first time). */
export async function loadPayments(ctx: ChapterContext): Promise<Payment[]> {
  const rows = await ctx.rows(paymentsQuery());
  return rows.map((r) => ({
    tx: String(r.tx),
    ts: String(r.ts),
    wallet: String(r.wallet),
    btc: num(r.btc),
    nOut: num(r.n_out),
    payers: ((r.payers as string[] | null) ?? []).map(String),
  }));
}

export async function loadCase(ctx: ChapterContext): Promise<CaseData> {
  const payments = await loadPayments(ctx);
  const rows = await ctx.rows(trailQuery());
  return buildCase(payments, rows);
}

export function buildCase(payments: Payment[], rows: Row[]): CaseData {
  const byTx = new Map<string, Transfer>();
  for (const r of rows) {
    if (r.kind !== 'tx') continue;
    byTx.set(String(r.tx), {
      tx: String(r.tx),
      hop: num(r.hop),
      ts: String(r.ts),
      nIn: num(r.n_in),
      nOut: num(r.n_out),
      service: Boolean(r.service),
      ins: [],
      outs: [],
      inBtc: 0,
      ransomBtc: 0,
      share: 0,
    });
  }
  for (const r of rows) {
    const t = byTx.get(String(r.tx));
    if (!t || !r.address) continue;
    if (r.kind === 'in') t.ins.push({ address: String(r.address), btc: num(r.btc), inputs: num(r.inputs) });
    if (r.kind === 'out') t.outs.push({ address: String(r.address), btc: num(r.btc), spent: Boolean(r.spent) });
  }
  const transfers = [...byTx.values()].sort((a, b) => a.hop - b.hop || a.ts.localeCompare(b.ts));

  // The haircut method: a transfer passes on the ransom share of what went into it. An address's
  // share is the ransom share of everything it received on the trail.
  const received = new Map<string, { ransom: number; total: number }>();
  for (const w of RANSOM_WALLETS) received.set(w, { ransom: 1, total: 1 });
  const addressHop = new Map<string, number>();
  for (const t of transfers) {
    t.inBtc = t.ins.reduce((s, i) => s + i.btc, 0);
    t.ransomBtc = t.ins.reduce((s, i) => {
      const got = received.get(i.address);
      return s + (got && got.total ? i.btc * Math.min(1, got.ransom / got.total) : 0);
    }, 0);
    t.share = t.inBtc ? Math.min(1, t.ransomBtc / t.inBtc) : 0;
    for (const o of t.outs) {
      const got = received.get(o.address) ?? { ransom: 0, total: 0 };
      got.ransom += o.btc * t.share;
      got.total += o.btc;
      received.set(o.address, got);
      if (!addressHop.has(o.address)) addressHop.set(o.address, t.hop + 1);
    }
  }

  const payerOwner = owners(payments.map((p) => p.payers));
  const trailOwner = owners(transfers.filter((t) => !t.service).map((t) => t.ins.map((i) => i.address)));
  return { payments, transfers, byTx, payerOwner, trailOwner, addressHop };
}

/**
 * The common-input rule: every address spent in one transaction is controlled by whoever signed
 * it, so addresses that ever paid together share an owner. Returns address -> owner id (the
 * first address of the group in sorted order, so the answer does not depend on row order).
 */
export function owners(groups: string[][]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let root = a;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = a;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  for (const g of groups) for (const a of g) if (!parent.has(a)) parent.set(a, a);
  for (const g of groups) for (let i = 1; i < g.length; i++) {
    const [x, y] = [find(g[0]!), find(g[i]!)];
    if (x !== y) parent.set(x < y ? y : x, x < y ? x : y);
  }
  return new Map([...parent.keys()].map((a) => [a, find(a)]));
}

/** Money on the trail at its end: still unspent, taken in by services, or moving past the last hop. */
export function outcome(c: CaseData) {
  const intoServices = c.transfers.filter((t) => t.service).reduce((s, t) => s + t.ransomBtc, 0);
  const onTrail = new Set(c.transfers.map((t) => t.tx));
  let unspent = 0;
  for (const t of c.transfers) for (const o of t.outs) if (!o.spent) unspent += o.btc * t.share;
  const paid = c.payments.reduce((s, p) => s + p.btc, 0);
  return { paid, intoServices, unspent, onTrail: onTrail.size };
}
