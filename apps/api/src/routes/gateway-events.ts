import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router, Request } from 'express';
import { z } from 'zod';
import config from '../config/env';
import { enqueueGatewayEvent, getEstablishment, readIntegration } from '../storage';

const router = Router();
const eventSchema = z
  .object({
    id: z.string().regex(/^evt_[a-zA-Z0-9_-]{1,100}$/),
    type: z.literal('message.received'),
    occurred_at: z.string().datetime({ offset: true }),
    connection_id: z.string().regex(/^conn_[a-zA-Z0-9_-]{1,100}$/),
    external_customer_id: z.string().uuid(),
    data: z
      .object({
        message_id: z.string().min(1).max(512),
        from: z.string().regex(/^\d{5,15}$/),
        kind: z.literal('text'),
        text: z
          .string()
          .min(1)
          .refine((value) => Array.from(value).length <= 4096),
      })
      .strict(),
  })
  .strict();

router.post('/', async (req, res) => {
  const secret = config.gateway.webhookSecret;
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const timestamp = req.get('X-Gateway-Timestamp') || '';
  const signature = req.get('X-Gateway-Signature') || '';
  if (
    !secret ||
    !raw ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^sha256=[a-f0-9]{64}$/.test(signature)
  ) {
    res.sendStatus(401);
    return;
  }
  const digest = createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(raw)
    .digest();
  if (!timingSafeEqual(digest, Buffer.from(signature.slice(7), 'hex'))) {
    res.sendStatus(401);
    return;
  }
  const parsed = eventSchema.safeParse(req.body);
  if (!parsed.success) {
    res.sendStatus(400);
    return;
  }
  const event = parsed.data;
  try {
    await getEstablishment(event.external_customer_id);
    const state = await readIntegration<{ connectionId?: string }>(
      event.external_customer_id,
      'whatsapp',
    );
    if (state?.connectionId !== event.connection_id) {
      res.sendStatus(403);
      return;
    }
    const outcome = await enqueueGatewayEvent(event, raw.toString('utf8'));
    if (outcome === 'conflict') {
      res.sendStatus(409);
      return;
    }
    res.sendStatus(202);
    const { wakeGatewayWorker } =
      require('../services/gateway-messages') as typeof import('../services/gateway-messages');
    wakeGatewayWorker();
  } catch {
    // Unknown tenants are rejected. Database failures return retryable status.
    try {
      await getEstablishment(event.external_customer_id);
    } catch {
      res.sendStatus(403);
      return;
    }
    res.sendStatus(503);
  }
});
export default router;
