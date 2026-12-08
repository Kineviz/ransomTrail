import type { NextFunction, Request, Response } from 'express';
import { appOrigins, config } from './config';

/**
 * The server only listens on loopback, but a web page in the user's browser can still
 * send requests to it. Reject any request whose Host is not loopback (DNS rebinding)
 * or whose Origin is not the app itself (cross-site requests).
 */
export function localOnly(req: Request, res: Response, next: NextFunction) {
  const host = req.headers.host ?? '';
  const hostOk = [`${config.host}:${config.port}`, `localhost:${config.port}`].includes(host);
  const origin = req.headers.origin;
  const originOk = !origin || appOrigins().includes(origin);
  if (!hostOk || !originOk) {
    res.status(403).json({ error: 'This request did not come from the app on this computer, so it was refused.' });
    return;
  }
  next();
}
