import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Theme } from '../shared/types';
import { Investigation, chapterInfo } from './investigation';
import { authStatus, listProjects } from './bigquery';
import { Canvas } from './canvas';
import { CHAPTERS } from './chapters';
import { config } from './config';
import { explainError } from './errors';
import { GlBridge } from './gl/bridge';
import { CANVAS_PATH, canvasProxy } from './gl/proxy';
import { localOnly } from './security';

const gl = new GlBridge({ dataDir: config.runtimeDir, port: config.glBridgePort });
await gl.start();
const canvasPage = canvasProxy({ targetPort: config.glBridgePort, host: config.host });
const canvas = new Canvas(gl);
const investigation = new Investigation(canvas);

const server = express();
server.disable('x-powered-by');

type Handler = (req: Request, res: Response) => Promise<unknown>;
/** Send errors back as { error } with a message people can act on. */
const route = (fn: Handler) => (req: Request, res: Response, next: NextFunction) =>
  fn(req, res).then(
    (body) => {
      if (!res.headersSent) res.json(body ?? { ok: true });
    },
    (error: unknown) => {
      if (res.headersSent) return next(error);
      res.status(400).json({ error: explainError(error) });
    },
  );

const api = express.Router();
api.use(localOnly, express.json({ limit: '64kb' }));

api.get('/auth', route(async () => authStatus()));
api.get('/projects', route(async () => listProjects()));
api.get('/meta', route(async () => ({ chapters: CHAPTERS.map(chapterInfo) })));
api.get('/session', route(async () => ({ ...investigation.info(), view: investigation.current() })));

api.post('/session', route(async (req) => {
  const body = req.body as { projectId?: string; theme?: Theme };
  if (typeof body.projectId === 'string') investigation.setProject(body.projectId.trim());
  if (body.theme === 'light' || body.theme === 'dark') await investigation.setTheme(body.theme);
  return { ...investigation.info(), view: investigation.current() };
}));

api.get('/estimates', route(async () => investigation.estimates()));

api.post('/chapter', route(async (req) => {
  const { id } = req.body as { id?: string };
  const view = await investigation.open(String(id ?? ''));
  return { ...investigation.info(), view };
}));

api.post('/chapter/control', route(async (req) => {
  const { control, value } = req.body as { control?: string; value?: string };
  if (typeof control !== 'string' || typeof value !== 'string') throw new Error('Send a control and its value.');
  const view = await investigation.control(control, value);
  return { ...investigation.info(), view };
}));

api.get('/canvas', route(async () => {
  const page = await gl.page();
  // A page is about to load: it should not be handed the last step's scene (see Canvas.forget).
  await canvas.forget();
  // Always same origin: in development Vite forwards /canvas, socket included, to this server, so
  // the app can reach the engine inside the frame.
  return { url: `${CANVAS_PATH}${page.pathname}${page.search}` };
}));

server.use('/api', api);
server.use(CANVAS_PATH, localOnly, canvasPage.handler);

const dist = resolve(import.meta.dirname, '../dist');
if (config.production && existsSync(dist)) {
  server.use(localOnly, express.static(dist));
  server.get('/{*path}', localOnly, (_req, res) => res.sendFile(join(dist, 'index.html')));
}

const listener = server.listen(config.port, config.host, () => {
  const where = config.production ? `http://${config.host}:${config.port}` : `http://${config.host}:${config.devWebPort}`;
  console.log(`Ransom Trail is running. Open ${where}`);
});
listener.on('upgrade', canvasPage.upgrade);

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  listener.close();
  await gl.stop().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
