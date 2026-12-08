import { BigQuery } from '@google-cloud/bigquery';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GoogleAuth } from 'google-auth-library';
import type { AuthStatus } from '../shared/types';
import { config } from './config';

const SCOPES = ['https://www.googleapis.com/auth/cloud-platform'];
const SIGN_IN_HINT = 'Run "gcloud auth application-default login" in a terminal, then check again.';

/** Google sign-in comes from Application Default Credentials: the person's own account, no key files. */
export async function authStatus(): Promise<AuthStatus> {
  try {
    const auth = new GoogleAuth({ scopes: SCOPES });
    const client = await auth.getClient();
    const { token } = await client.getAccessToken();
    if (!token) return { signedIn: false, error: SIGN_IN_HINT };
    let account: string | undefined;
    const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
    if (info.ok) account = ((await info.json()) as { email?: string }).email;
    const defaultProject = await auth.getProjectId().catch(() => undefined);
    return { signedIn: true, account, defaultProject };
  } catch {
    return { signedIn: false, error: SIGN_IN_HINT };
  }
}

/** Projects the signed-in account can run BigQuery jobs in, to bill the queries to. */
export async function listProjects(): Promise<{ id: string; name: string }[]> {
  const client = await new GoogleAuth({ scopes: SCOPES }).getClient();
  const out: { id: string; name: string }[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL('https://bigquery.googleapis.com/bigquery/v2/projects');
    url.searchParams.set('maxResults', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const res = await client.request<{ projects?: { id: string; friendlyName?: string }[]; nextPageToken?: string }>({ url: url.toString() });
    for (const p of res.data.projects ?? []) out.push({ id: p.id, name: p.friendlyName ?? p.id });
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export type Params = Record<string, string | number | string[] | number[]>;
export type Row = Record<string, unknown>;

/** Make driver values JSON friendly: timestamps, dates and big numbers become plain values. */
function plain(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === 'object') {
    const v = value as { value?: unknown };
    if ('value' in v && Object.keys(v).length === 1) return plain(v.value);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  }
  return value;
}

export interface QueryOutcome {
  rows: Row[];
  /** Bytes this run billed to the person's project; 0 when the answer came from the cache. */
  bytes: number;
  cached: boolean;
}

/**
 * Runs the app's fixed queries on the person's billing project. Every query is dry-run first and
 * capped, and answers are kept on disk: the 2017 ledger never changes, so a result never does and a
 * step costs nothing the second time.
 */
export class Runner {
  private bq: BigQuery;
  scannedBytes = 0;
  queries = 0;
  cacheHits = 0;

  constructor(readonly projectId: string) {
    this.bq = new BigQuery({ projectId });
  }

  private key(sql: string, params: Params) {
    return createHash('sha256').update(sql).update(JSON.stringify(params)).digest('hex').slice(0, 32);
  }

  private cached(sql: string, params: Params, maxAgeMs: number): Row[] | undefined {
    const file = join(config.cacheDir, `${this.key(sql, params)}.json`);
    if (!existsSync(file)) return undefined;
    try {
      const { at, rows } = JSON.parse(readFileSync(file, 'utf8')) as { at: number; rows: Row[] };
      return Date.now() - at <= maxAgeMs ? rows : undefined;
    } catch {
      return undefined;
    }
  }

  /** Bytes a query would scan, or 0 when its answer is already on disk. Dry runs are free. */
  async estimate(sql: string, params: Params = {}, maxAgeMs = Number.POSITIVE_INFINITY): Promise<{ bytes: number; cached: boolean }> {
    if (this.cached(sql, params, maxAgeMs)) return { bytes: 0, cached: true };
    const [job] = await this.bq.createQueryJob({ query: sql, params, dryRun: true, useLegacySql: false });
    return { bytes: Number(job.metadata?.statistics?.totalBytesProcessed ?? 0), cached: false };
  }

  async run(sql: string, params: Params = {}, maxAgeMs = Number.POSITIVE_INFINITY): Promise<QueryOutcome> {
    const hit = this.cached(sql, params, maxAgeMs);
    if (hit) {
      this.cacheHits++;
      return { rows: hit, bytes: 0, cached: true };
    }
    const [job] = await this.bq.createQueryJob({
      query: sql,
      params,
      useLegacySql: false,
      // BigQuery itself refuses the job if it would bill more than this.
      maximumBytesBilled: String(config.maxBytesPerQuery),
    });
    // A script's results are read too early unless the job is waited for: a page can come back
    // empty while its later statements still run.
    await job.promise();
    const [rows] = await job.getQueryResults({ maxResults: 100_000 });
    const [meta] = await job.getMetadata();
    const bytes = Number(meta.statistics?.totalBytesProcessed ?? 0);
    const out = rows.map((r) => plain(r) as Row);
    this.queries++;
    this.scannedBytes += bytes;
    writeFileSync(join(config.cacheDir, `${this.key(sql, params)}.json`), JSON.stringify({ at: Date.now(), rows: out }));
    return { rows: out, bytes, cached: false };
  }
}
