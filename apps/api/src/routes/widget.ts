import { createHash } from 'node:crypto';
import path from 'node:path';
import { Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import config from '../config/env';
import {
  findWebMessages,
  getWidget,
  insertWebMessage,
  listWebMessages,
  webUsage,
  type Widget,
} from '../storage';
import { wakeWebWorker } from '../services/web-messages';
import { rateLimiter } from '../utils/rate-limit';

const keyPattern = /^web_[a-f0-9]{32}$/;
async function enabledWidget(key: string): Promise<Widget | undefined> {
  const widget = keyPattern.test(key) ? await getWidget(key) : undefined;
  return widget?.enabled ? widget : undefined;
}

/** The iframe document. Must be mounted before the static files. */
export function widgetPages(dist = path.resolve(__dirname, '../../../web/dist')) {
  const router = Router();
  // The page is only served with its framing policy, however the path is spelled.
  router.use((req, res, next) => {
    let requested = req.path;
    try {
      requested = decodeURIComponent(requested);
    } catch {
      // Keep the raw path; the static handler rejects malformed encodings itself.
    }
    if (path.posix.normalize(requested).toLowerCase() === '/widget.html') {
      res.sendStatus(404);
      return;
    }
    next();
  });
  router.get('/widget/:key', async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    const widget = await enabledWidget(req.params.key);
    if (!widget) {
      res.sendStatus(404);
      return;
    }
    res.set('Content-Security-Policy', `frame-ancestors ${widget.domains.join(' ') || "'none'"}`);
    res.sendFile(path.join(dist, 'widget.html'), { cacheControl: false }, (error) => {
      if (error) next(error);
    });
  });
  return router;
}

const message = z.object({
  id: z
    .string()
    .uuid()
    .transform((value) => value.toLowerCase()),
  text: z
    .string()
    .trim()
    .refine((value) => value.length > 0 && Array.from(value).length <= 2000),
});

function tooMany(res: Response, seconds: number) {
  res.set('Retry-After', String(seconds)).sendStatus(429);
}
function visitor(req: Request): string | undefined {
  const token = req.get('X-Widget-Visitor');
  return token && /^[a-f0-9]{64}$/.test(token)
    ? createHash('sha256').update(token).digest('hex')
    : undefined;
}

/** Public, session-free API used by the iframe. */
export function widgetApi() {
  const router = Router();
  const reads = rateLimiter(120);
  const ipWrites = rateLimiter(30);
  const visitorWrites = rateLimiter(10);

  // Serializes the limit check with the insert, per establishment.
  const queues = new Map<string, Promise<unknown>>();
  function inOrder<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const next = (queues.get(key) ?? Promise.resolve()).then(operation);
    const settled = next
      .catch(() => undefined)
      .then(() => {
        if (queues.get(key) === settled) queues.delete(key);
      });
    queues.set(key, settled);
    return next;
  }

  const available: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    if (!config.openai.apiKey) {
      res.sendStatus(503);
      return;
    }
    next();
  };
  const limitReads: RequestHandler = (req, res, next) => {
    const wait = reads(req.ip || 'unknown');
    if (wait) return tooMany(res, wait);
    next();
  };

  router.get('/:key/config', available, limitReads, async (req, res) => {
    const widget = await enabledWidget(String(req.params.key));
    if (!widget) {
      res.sendStatus(404);
      return;
    }
    res.json({ title: widget.title, greeting: widget.greeting, color: widget.color });
  });

  router.get('/:key/messages', available, limitReads, async (req, res) => {
    const widget = await enabledWidget(String(req.params.key));
    if (!widget) {
      res.sendStatus(404);
      return;
    }
    const sender = visitor(req);
    if (!sender) {
      res.sendStatus(400);
      return;
    }
    const messages = (await listWebMessages(widget.id, sender)).map(
      ({ id, text, reply, status }) =>
        status === 'done'
          ? { id, text, reply, status: 'answered' }
          : { id, text, reply: null, status: status === 'failed' ? 'failed' : 'pending' },
    );
    res.json({ messages });
  });

  router.post('/:key/messages', available, async (req, res) => {
    if (req.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      res.sendStatus(415);
      return;
    }
    const ipWait = ipWrites(req.ip || 'unknown');
    if (ipWait) return tooMany(res, ipWait);
    const widget = await enabledWidget(String(req.params.key));
    if (!widget) {
      res.sendStatus(404);
      return;
    }
    const sender = visitor(req);
    const input = message.safeParse(req.body);
    if (!sender || !input.success) {
      res.sendStatus(400);
      return;
    }
    const visitorWait = visitorWrites(sender);
    if (visitorWait) return tooMany(res, visitorWait);
    const { id, text } = input.data;

    // Returns the status to send, or the seconds to wait when a limit applies.
    const outcome = await inOrder(widget.id, async () => {
      const existing = async () => {
        const found = await findWebMessages(widget.id, id);
        if (!found.length) return undefined;
        const [row] = found;
        const same =
          found.length === 1 &&
          row.connection_id === widget.id &&
          row.sender === sender &&
          row.text === text;
        return { status: same ? 202 : 409 };
      };
      const previous = await existing();
      if (previous) return previous;
      const usage = await webUsage(widget.id, sender);
      if (usage.unanswered >= 3) return { wait: 5 };
      if (usage.daily >= (config.widgetDailyLimit ?? 500)) {
        const free = (usage.oldest ?? Date.now()) + 24 * 60 * 60 * 1000 - Date.now();
        return { wait: Math.max(1, Math.ceil(free / 1000)) };
      }
      if (await insertWebMessage(widget.tenant_id, widget.id, sender, id, text))
        return { status: 202 };
      return (await existing()) ?? { status: 409 };
    });
    if ('wait' in outcome) return tooMany(res, outcome.wait!);
    res.sendStatus(outcome.status);
    if (outcome.status === 202) wakeWebWorker();
  });
  return router;
}
