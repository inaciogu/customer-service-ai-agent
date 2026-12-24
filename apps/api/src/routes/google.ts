import { Request, Response, Router } from 'express';
import { getCalendar } from '../services/calendar.service';

const router = Router();

router.get('/', async (_req, res) => {
  const calendarService = await getCalendar(res.locals.tenantId);
  res
    .set('Cache-Control', 'no-store')
    .json({ status: calendarService.getStatus(), label: calendarService.getLabel() });
});

router.post('/start', async (_req, res) => {
  const calendarService = await getCalendar(res.locals.tenantId);
  if (calendarService.getStatus() === 'unconfigured') {
    res.status(503).json({ error: 'Google Calendar is not configured' });
    return;
  }
  try {
    res
      .set('Cache-Control', 'no-store')
      .json({ url: calendarService.getAuthUrl(res.locals.sessionId) });
  } catch {
    res.status(500).json({ error: 'Could not start Google Calendar authorization' });
  }
});

export async function googleCallback(req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  const { code, state, error } = req.query;
  if (typeof state !== 'string' || !state) {
    res.redirect('/?google=error');
    return;
  }
  try {
    const calendarService = await getCalendar(res.locals.tenantId);
    if (typeof error === 'string') {
      calendarService.cancelAttempt(state, res.locals.sessionId);
      res.redirect(error === 'access_denied' ? '/?google=cancelled' : '/?google=error');
      return;
    }
    if (typeof code !== 'string' || !code) throw new Error('Missing code');
    await calendarService.setCredentials(code, state, res.locals.sessionId);
    res.redirect('/?google=connected');
  } catch {
    res.redirect('/?google=error');
  }
}

export default router;
