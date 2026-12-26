import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Router, RequestHandler, Response } from 'express';
import { z } from 'zod';
import config from '../config/env';
import * as storage from '../storage';
import google, { googleCallback } from './google';
import whatsapp from './whatsapp';
import widgetSettings from './widget-settings';

const router = Router();
const lifetime = 8 * 60 * 60 * 1000;
const cookieOptions = {
  httpOnly: true,
  secure: config.environment === 'production',
  sameSite: 'lax' as const,
  path: '/api',
};

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(128),
});
const name = z.string().trim().min(1).max(100);
const profile = z.object({ name, instructions: z.string().trim().max(4000) });
const document = z.object({
  title: z.string().trim().min(1).max(150),
  content: z.string().trim().min(1).max(20000),
});

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

// Bound expensive password derivations before any database lookup.
const attempts = new Map<string, { count: number; until: number }>();
const limitAuth: RequestHandler = (req, res, next) => {
  const now = Date.now();
  const ip = req.ip || 'unknown';
  for (const [address, entry] of attempts) if (entry.until <= now) attempts.delete(address);
  const entry = attempts.get(ip) ?? { count: 0, until: now + 60000 };
  attempts.set(ip, entry);
  if (++entry.count > 20) {
    res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000))).sendStatus(429);
    return;
  }
  next();
};

router.use(
  [
    '/session',
    '/register',
    '/establishment',
    '/documents',
    '/test',
    '/knowledge',
    '/integrations',
    '/auth/google/callback',
  ],
  async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      req.get('content-type')?.split(';')[0].trim() !== 'application/json'
    ) {
      res.sendStatus(415);
      return;
    }
    const id = req.headers.cookie?.match(/(?:^|;\s*)agent_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const owner = id && (await storage.findSession(id));
    if (owner) Object.assign(res.locals, { sessionId: id, tenantId: owner.id, email: owner.email });
    next();
  },
);

async function signIn(res: Response, tenantId: string, email: string) {
  if (res.locals.sessionId) await storage.closeSession(res.locals.sessionId);
  const id = await storage.openSession(tenantId, lifetime);
  res.cookie('agent_session', id, { ...cookieOptions, maxAge: lifetime }).json({
    authenticated: true,
    email,
    establishment: await storage.getEstablishment(tenantId),
  });
}
router.get('/session', async (_req, res) => {
  const { tenantId, email } = res.locals;
  res.json(
    tenantId
      ? { authenticated: true, email, establishment: await storage.getEstablishment(tenantId) }
      : { authenticated: false },
  );
});
router.post('/register', limitAuth, async (req, res) => {
  const input = credentials.extend({ name }).safeParse(req.body);
  if (!input.success) {
    res.sendStatus(400);
    return;
  }
  const { email, password, name: businessName } = input.data;
  const salt = randomBytes(16).toString('hex');
  const hash = (await derive(password, salt)).toString('hex');
  const id = await storage.createEstablishment(businessName, email, salt + ':' + hash);
  if (!id) {
    res.sendStatus(409);
    return;
  }
  await signIn(res, id, email);
});
router.post('/session', limitAuth, async (req, res) => {
  const input = credentials.safeParse(req.body);
  if (!input.success) {
    res.sendStatus(401);
    return;
  }
  const { email, password } = input.data;
  const owner = await storage.lookupOwner(email);
  const [salt, hash] = owner?.hash.split(':') ?? [randomBytes(16).toString('hex'), ''];
  const candidate = await derive(password, salt);
  if (!owner || !timingSafeEqual(candidate, Buffer.from(hash, 'hex'))) {
    res.sendStatus(401);
    return;
  }
  await signIn(res, owner.id, email);
});
router.delete('/session', async (_req, res) => {
  if (res.locals.sessionId) await storage.closeSession(res.locals.sessionId);
  res.clearCookie('agent_session', cookieOptions).sendStatus(204);
});

const requireSession: RequestHandler = (req, res, next) => {
  if (!res.locals.tenantId) {
    res.sendStatus(401);
    return;
  }
  // This is a stale-tab guard. Only the session determines the tenant.
  const expected = req.get('X-Establishment-Id');
  if ((expected || req.method !== 'GET') && expected !== res.locals.tenantId) {
    res.set('X-Account-Changed', 'true').sendStatus(403);
    return;
  }
  next();
};
router.use(
  ['/integrations', '/establishment', '/documents', '/test', '/knowledge'],
  requireSession,
);
router.put('/establishment', async (req, res) => {
  const input = profile.safeParse(req.body);
  if (!input.success) {
    res.sendStatus(400);
    return;
  }
  res.json(
    await storage.updateEstablishment(
      res.locals.tenantId,
      input.data.name,
      input.data.instructions,
    ),
  );
});
router.get('/documents', async (_req, res) => {
  res.json(await storage.listDocuments(res.locals.tenantId));
});
router.post('/documents', async (req, res) => {
  const input = document.safeParse(req.body);
  if (!input.success) {
    res.sendStatus(400);
    return;
  }
  res
    .status(201)
    .json(await storage.addDocument(res.locals.tenantId, input.data.title, input.data.content));
});
router.delete('/documents/:id', async (req, res) => {
  res.sendStatus((await storage.deleteDocument(res.locals.tenantId, req.params.id)) ? 204 : 404);
});
router.use('/integrations/google', google);
router.use('/integrations/whatsapp', whatsapp);
router.use('/integrations/widget', widgetSettings);
router.get(
  '/auth/google/callback',
  (_req, res, next) => {
    if (!res.locals.sessionId) {
      res.redirect('/?google=error');
      return;
    }
    next();
  },
  googleCallback,
);

export default router;
