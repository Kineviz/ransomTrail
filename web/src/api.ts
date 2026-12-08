async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body;
}

export const get = async <T,>(path: string): Promise<T> => parse<T>(await fetch(`/api${path}`));

export const post = async <T,>(path: string, body: unknown): Promise<T> =>
  parse<T>(await fetch(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** On-demand BigQuery pricing, US multi-region, per TiB scanned. */
const USD_PER_TIB = 6.25;
export const costOf = (bytes: number) => {
  const usd = (bytes / 1024 ** 4) * USD_PER_TIB;
  return usd < 0.01 ? 'under 1¢' : `about $${usd.toFixed(2)}`;
};
