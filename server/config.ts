import { mkdirSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const port = (name: string, fallback: number) => {
  const raw = process.env[name];
  const value = raw ? Number.parseInt(raw, 10) : fallback;
  if (!Number.isInteger(value) || value <= 0 || value > 65535) throw new Error(`${name} must be a port number`);
  return value;
};

const cacheDir = process.env.RANSOM_TRAIL_CACHE ?? join(homedir(), '.ransom-trail', 'cache');
mkdirSync(cacheDir, { recursive: true });

export const config = {
  host: '127.0.0.1',
  /** The app: API, canvas and, in production, the web client. */
  port: port('PORT', 8800),
  /** Port gl-mcp itself listens on. */
  glBridgePort: port('GL_BRIDGE_PORT', 8802),
  /** Vite dev server, allowed as an origin in development. */
  devWebPort: port('WEB_PORT', 5180),
  /**
   * BigQuery refuses any query that would bill more than this. The Bitcoin ledger is large: the
   * biggest query here, the ransom payments over three months, bills about 20 GiB.
   */
  maxBytesPerQuery: 40 * 1024 ** 3,
  /** Query results already paid for. The 2017 ledger never changes, so they never go stale. */
  cacheDir,
  /** Scratch folder for files handed to gl-mcp. */
  runtimeDir: mkdtempSync(join(tmpdir(), 'ransom-trail-')),
  production: process.env.NODE_ENV === 'production',
};

export const appOrigins = () => {
  const origins = [`http://${config.host}:${config.port}`, `http://localhost:${config.port}`];
  if (!config.production) origins.push(`http://${config.host}:${config.devWebPort}`, `http://localhost:${config.devWebPort}`);
  return origins;
};
