import http from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import { appOrigins, config } from '../config';

/** Path the canvas is served under, on the app's own port. */
export const CANVAS_PATH = '/canvas';

/**
 * gl-mcp serves its canvas page on its own port with X-Frame-Options: DENY. This proxy serves the
 * same page under /canvas on the app's port, so the app can frame it and a single forwarded port
 * (for example over SSH) is enough to use the app from another computer.
 *
 * - The page's absolute asset paths (/assets/...) are rewritten to /canvas/assets/...
 * - X-Frame-Options is replaced with a CSP that lets only this app frame the page.
 * - The page would open its WebSocket at the root of the port; it is moved under /canvas too, so
 *   in development Vite can forward it alongside the page without taking over Vite's own socket.
 *   Those upgrades go to gl-mcp with the Origin rewritten to what gl-mcp expects.
 * - gl-mcp accepts one canvas page at a time and turns any other away as busy. A reload often
 *   connects before the old page's socket has closed, so the newest page takes over: each page
 *   load gets an id, the proxy closes the previous connection first, and a page that was
 *   replaced cannot take the canvas back by reconnecting.
 * gl-mcp's own random page token still guards the page and the WebSocket.
 */

/**
 * Runs in the canvas page before gl-mcp's player: moves its WebSocket under /canvas and tags it
 * with an id for this page load.
 */
const PAGE_ID_SCRIPT =
  '<script>(()=>{const id=crypto.randomUUID();const W=window.WebSocket;' +
  'function T(u,p){const x=new URL(u,location.href);if(x.host===location.host&&!x.pathname.startsWith("' + CANVAS_PATH + '/"))x.pathname="' + CANVAS_PATH + '"+x.pathname;x.searchParams.set("page",id);return p===undefined?new W(x):new W(x,p)}' +
  'T.prototype=W.prototype;Object.assign(T,{CONNECTING:0,OPEN:1,CLOSING:2,CLOSED:3});window.WebSocket=T})();</script>';

/** Time for gl-mcp to notice the old socket closed before the new page connects. */
const TAKEOVER_DELAY_MS = 300;
/** Remember this many replaced page ids. */
const MAX_RETIRED = 50;
export function canvasProxy(opts: { targetPort: number; host: string }) {
  const target = `http://${opts.host}:${opts.targetPort}`;
  const frameAncestors = `frame-ancestors 'self' ${appOrigins().join(' ')}`;

  /** Express handler mounted at CANVAS_PATH; req.url arrives without the prefix. */
  const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const headers = { ...req.headers, host: `${opts.host}:${opts.targetPort}` };
    delete headers['accept-encoding']; // plain bodies, so the page can be rewritten
    const upstream = http.request({ host: opts.host, port: opts.targetPort, method: req.method, path: req.url, headers }, (up) => {
      const out = { ...up.headers };
      delete out['x-frame-options'];
      out['content-security-policy'] = frameAncestors;
      if (!String(up.headers['content-type'] ?? '').includes('text/html')) {
        res.writeHead(up.statusCode ?? 502, out);
        up.pipe(res);
        return;
      }
      const chunks: Buffer[] = [];
      up.on('data', (c: Buffer) => chunks.push(c));
      up.on('end', () => {
        const body = Buffer.concat(chunks)
          .toString('utf8')
          .replaceAll('"/assets/', `"${CANVAS_PATH}/assets/`)
          .replace('<head>', `<head>${PAGE_ID_SCRIPT}`);
        delete out['content-length'];
        res.writeHead(up.statusCode ?? 502, out);
        res.end(body);
      });
    });
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('The graph canvas is not running.');
    });
    req.pipe(upstream);
  };

  let current: { page: string; socket: Duplex; upstream: net.Socket } | undefined;
  const retired: string[] = [];

  /** Close the connected page, and wait until gl-mcp has seen it go. `next` is the page taking over. */
  const retire = async (next: string) => {
    const old = current;
    if (!old) return;
    current = undefined;
    if (old.page && old.page !== next && !retired.includes(old.page)) retired.push(old.page);
    if (retired.length > MAX_RETIRED) retired.shift();
    const closed = new Promise<void>((done) => (old.upstream.destroyed ? done() : old.upstream.once('close', () => done())));
    old.upstream.destroy();
    old.socket.destroy();
    await closed;
    await new Promise((done) => setTimeout(done, TAKEOVER_DELAY_MS));
  };

  /** For the HTTP server's 'upgrade' event. Only the app's own pages may open the socket. */
  const upgrade = async (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    const host = req.headers.host ?? '';
    const hostOk = [`${config.host}:${config.port}`, `localhost:${config.port}`].includes(host);
    const originOk = !req.headers.origin || appOrigins().includes(req.headers.origin);
    if (!hostOk || !originOk) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://canvas');
    if (url.pathname === CANVAS_PATH || url.pathname.startsWith(`${CANVAS_PATH}/`)) url.pathname = url.pathname.slice(CANVAS_PATH.length) || '/';
    const page = url.searchParams.get('page') ?? '';
    url.searchParams.delete('page');
    // A page that a newer one replaced stays replaced, so two open tabs do not take turns.
    if (page && retired.includes(page)) {
      socket.end('HTTP/1.1 409 Conflict\r\n\r\n');
      return;
    }
    socket.on('error', () => socket.destroy());
    await retire(page);
    if (socket.destroyed) return;

    const upstream = net.connect(opts.targetPort, opts.host, () => {
      const headers = { ...req.headers, host: `${opts.host}:${opts.targetPort}`, origin: target };
      const lines = [`${req.method} ${url.pathname}${url.search} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)];
      upstream.write(lines.join('\r\n') + '\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const mine = { page, socket, upstream };
    current = mine;
    const close = () => {
      upstream.destroy();
      socket.destroy();
      if (current === mine) current = undefined;
    };
    upstream.on('error', close);
    upstream.on('close', close);
    socket.on('close', close);
  };

  return { handler, upgrade };
}
