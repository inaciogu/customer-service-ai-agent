import { Router, Request, Response, NextFunction } from 'express';
import { getGateway, GatewayError, SignupResult } from '../services/gateway.service';

const router = Router();

function respondError(error: unknown, res: Response): void {
  if (error instanceof GatewayError) {
    res.status(error.status).json({ error: error.code });
    return;
  }
  res.status(500).json({ error: 'integration_error' });
}

router.get('/', async (_req, res) => {
  try {
    res.json(await getGateway(res.locals.tenantId).getStatus());
  } catch (error) {
    respondError(error, res);
  }
});

router.post('/start', async (_req, res) => {
  try {
    res.json(await getGateway(res.locals.tenantId).start(res.locals.sessionId));
  } catch (error) {
    respondError(error, res);
  }
});

router.post('/complete', async (req: Request, res: Response, _next: NextFunction) => {
  const input = req.body as SignupResult | undefined;
  const validId = (value: unknown): value is string =>
    typeof value === 'string' && /^\d{1,32}$/.test(value);
  if (
    !input ||
    typeof input.id !== 'string' ||
    input.id.length > 100 ||
    !input.id ||
    typeof input.code !== 'string' ||
    !input.code ||
    input.code.length > 4096 ||
    !validId(input.phone_number_id) ||
    !Array.isArray(input.waba_ids) ||
    !input.waba_ids.length ||
    input.waba_ids.length > 5 ||
    !input.waba_ids.every(validId)
  ) {
    res.status(400).json({ error: 'invalid_signup_result' });
    return;
  }
  try {
    res.json(await getGateway(res.locals.tenantId).complete(res.locals.sessionId, input));
  } catch (error) {
    respondError(error, res);
  }
});

export default router;
