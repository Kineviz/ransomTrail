import type { Evidence, LegendItem, Series } from '../../shared/types';
import type { Canvas } from '../canvas';
import { RANSOM_WALLETS } from '../sql';
import type { CaseData, Transfer } from './case';

/**
 * The case's colors, for the canvas's dark stage. Red is kept for the ransom itself; everything
 * that is not part of the story steps back into slate.
 */
export const COLORS = {
  ransom: '#FF4D52',
  transfer: '#9AA9B8',
  service: '#B48CFF',
  payer: '#6E8296',
  viaService: '#2ED3B7',
  unspent: '#FFB224',
  other: '#3B4856',
  // Bright enough to read as a line on the stage, not only as the particles that run along it.
  edge: '#4D6177',
} as const;

/** One blue for hops away from the ransom wallets: bright near the ransom, fading further out. */
export const HOP_RAMP = ['#A8D1FF', '#8CC0FA', '#72AEF2', '#5B9BE6', '#4B88D6', '#3F76C2', '#3666AC', '#2F5896'];

/** A share of ransom from none to all: slate that sinks into the stage, up to the ransom red. */
export const SHARE_RAMP = ['#34414F', '#5B3C4A', '#8A3D4B', '#C3404C', '#FF4D52'];

export const WALLET_NAMES: Record<string, string> = {
  [RANSOM_WALLETS[0]!]: 'Ransom wallet 12t9',
  [RANSOM_WALLETS[1]!]: 'Ransom wallet 13AM',
  [RANSOM_WALLETS[2]!]: 'Ransom wallet 115p',
};
export const isRansom = (address: string) => address in WALLET_NAMES;

export const wid = (address: string) => `W:${address}`;
export const tid = (tx: string) => `T:${tx}`;

/** Addresses and hashes are long; the first and last few characters are enough to tell them apart. */
export const short = (id: string) => (id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id);
export const walletName = (address: string) => WALLET_NAMES[address] ?? short(address);

export const btc = (v: number, digits = 2) => `${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} BTC`;
export const fmt = (v: number) => Math.round(v).toLocaleString('en-US');
export const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '0%');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "3 August 2017" from an ISO timestamp, in UTC as the ledger records it. */
export const day = (ts: string) => {
  const d = new Date(ts);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export const time = (ts: string) => `${ts.slice(11, 16)} UTC`;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export const dot = (label: string, color: string): LegendItem => ({ label, color, shape: 'dot' });
export const line = (label: string, color: string): LegendItem => ({ label, color, shape: 'line' });

/**
 * The trail as a graph: wallets (addresses) and transfers (transactions). Money runs from a wallet
 * into a transfer (SPENT) and from a transfer to a wallet (PAID). Only transfers up to `maxHop`.
 */
export function trailGraph(c: CaseData, maxHop: number, extra: (t: Transfer) => Record<string, unknown> = () => ({})) {
  const transfers = c.transfers.filter((t) => t.hop <= maxHop);
  const shown = new Set(transfers.map((t) => t.tx));
  const wallets = new Map<string, Record<string, unknown>>();
  const wallet = (address: string) => {
    if (!wallets.has(address)) {
      const hop = isRansom(address) ? 0 : c.addressHop.get(address);
      wallets.set(address, {
        id: wid(address),
        name: walletName(address),
        address,
        kind: 'Wallet',
        role: isRansom(address) ? 'Ransom wallet' : hop === undefined ? 'Other money mixed in' : 'On the trail',
        hop: hop ?? -1,
        owner: c.trailOwner.get(address) ?? address,
        btc: 0,
        caption: isRansom(address) ? walletName(address) : '',
        ...(isRansom(address) ? { col: 0 } : {}),
      });
    }
    return wallets.get(address)!;
  };
  const spent: Record<string, unknown>[] = [];
  const paid: Record<string, unknown>[] = [];
  for (const t of transfers) {
    for (const i of t.ins) {
      // Columns for the layered layout: ransom wallets first, then each hop's transfers, then the
      // addresses they paid. Outside money sits in the column just before the transfer it joins.
      const w = wallet(i.address);
      if (w.role === 'Other money mixed in') w.col = Math.min((w.col as number | undefined) ?? Infinity, 2 * t.hop);
      spent.push({ from: wid(i.address), to: tid(t.tx), btc: round(i.btc), inputs: i.inputs, ts: t.ts, flow: flowOf(t) });
    }
    if (t.service) continue;
    for (const o of t.outs) {
      const w = wallet(o.address);
      w.btc = round((w.btc as number) + o.btc);
      if (w.col === undefined) w.col = 2 * t.hop + 2;
      paid.push({ from: tid(t.tx), to: wid(o.address), btc: round(o.btc), spent: o.spent, ts: t.ts, flow: flowOf(t) });
    }
  }
  for (const w of wallets.values()) w.weight = isRansom(w.address as string) ? 1 : weight(w.btc as number);
  const transferRows = transfers.map((t) => ({
    id: tid(t.tx),
    name: t.service ? `Service, ${t.nIn} in` : short(t.tx),
    tx: t.tx,
    kind: 'Transfer',
    role: t.service ? 'Service' : t.hop === 0 ? 'Cash-out' : 'Transfer',
    hop: t.hop,
    ts: t.ts,
    btc: round(t.inBtc),
    ransom_btc: round(t.ransomBtc),
    share: round(t.share),
    n_in: t.nIn,
    n_out: t.nOut,
    weight: weight(t.service ? t.ransomBtc : t.inBtc),
    col: 2 * t.hop + 1,
    caption: '',
    ...extra(t),
  }));
  return { transfers, shown, wallets: [...wallets.values()], transferRows, spent, paid };
}

export const round = (v: number) => Math.round(v * 1e8) / 1e8;

/**
 * How brightly money runs along a transfer's edges on the canvas, 0 to 1: its share of ransom, so
 * the particles fade as other money dilutes the trail. Never quite 0, so the whole trail moves.
 */
const flowOf = (t: Transfer) => Math.round(Math.max(0.35, t.share) * 100) / 100;

/**
 * A node size from an amount of bitcoin, on a log scale so one large wallet does not shrink the
 * rest: `min` for nothing, `max` at 50 BTC (about the whole ransom).
 */
/**
 * A node's weight on the canvas, 0 to 1, from an amount of bitcoin: on a log scale, so one large
 * wallet does not shrink all the others, and 1 at 50 BTC, about the whole ransom.
 */
export const weight = (amount: number) => Math.round(Math.min(1, Math.log1p(Math.max(0, amount)) / Math.log1p(50)) * 1000) / 1000;

/** Layered spacing is in the same units as node sizes: a gap a little wider than a large node. */
const NODE_GAP = 0.45;

/**
 * Money flows left to right, one column per step of the trail. The gap between columns follows
 * the tallest column, so the drawing comes out about 1.6 times as wide as it is tall.
 */
export function flowLayout(rows: object[]) {
  const counts = new Map<number, number>();
  for (const { col } of rows as { col?: unknown }[]) if (typeof col === 'number') counts.set(col, (counts.get(col) ?? 0) + 1);
  const tallest = Math.max(1, ...counts.values());
  const columns = Math.max(1, ...counts.keys()) + 1;
  const levelGap = Math.min(12, Math.max(0.6, (1.6 * tallest * NODE_GAP) / columns));
  return { name: 'layered', options: { direction: 'LR', rankBy: 'col', nodeGap: NODE_GAP, levelGap, relationships: ['SPENT', 'PAID'] } };
}

/** Size nodes by their `weight`, per category, between a smallest and a largest size. */
export async function sizeByWeight(canvas: Canvas, sizes: Record<string, [number, number]>) {
  for (const [category, [minSize, maxSize]] of Object.entries(sizes)) await canvas.try('sizeByProperty', { property: 'weight', category, minSize, maxSize });
}

/** Every node id of a trail graph, and the ids of the nodes the story is about. */
export function trailIds(g: ReturnType<typeof trailGraph>) {
  const all = [...g.wallets.map((w) => w.id as string), ...g.transferRows.map((t) => t.id)];
  const ransom = g.wallets.filter((w) => w.role === 'Ransom wallet').map((w) => w.id as string);
  const services = g.transferRows.filter((t) => t.role === 'Service').map((t) => t.id);
  const cashout = g.transferRows.filter((t) => t.role === 'Cash-out').map((t) => t.id);
  return { all, ransom, services, cashout };
}

/** Node and edge sets for `canvas.draw` from a trail graph. */
export function trailSets(g: ReturnType<typeof trailGraph>) {
  return {
    nodes: [
      { category: 'Wallet', rows: g.wallets, label: 'name' },
      { category: 'Transfer', rows: g.transferRows, label: 'name' },
    ],
    edges: [
      { relationship: 'SPENT', rows: g.spent, sourceCategory: 'Wallet', targetCategory: 'Transfer' },
      { relationship: 'PAID', rows: g.paid, sourceCategory: 'Transfer', targetCategory: 'Wallet' },
    ].filter((e) => e.rows.length),
  };
}

export const txEvidence = (label: string, tx: string, note: string): Evidence => ({ label, id: tx, kind: 'tx', note });
export const addressEvidence = (label: string, address: string, note: string): Evidence => ({ label, id: address, kind: 'address', note });

/** Bars by ISO week, Monday first, between two dates. */
export function weekly(title: string, unit: string, items: { ts: string; value: number }[], from: string, to: string): Series {
  const start = Date.parse(`${from}T00:00:00Z`);
  const weeks = Math.ceil((Date.parse(`${to}T00:00:00Z`) - start) / (7 * 86_400_000));
  const points = Array.from({ length: weeks }, (_, i) => {
    const d = new Date(start + i * 7 * 86_400_000);
    return { label: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]!.slice(0, 3)}`, value: 0 };
  });
  for (const it of items) {
    const i = Math.floor((Date.parse(it.ts) - start) / (7 * 86_400_000));
    if (points[i]) points[i].value += it.value;
  }
  return { title, unit, points };
}
