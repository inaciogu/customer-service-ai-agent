import { Router } from 'express';
import { z } from 'zod';
import config from '../config/env';
import { getTenantWidget, saveWidget, type Widget } from '../storage';

const defaults = {
  enabled: false,
  domains: [] as string[],
  title: 'Atendimento',
  greeting: 'Olá! Como posso ajudar?',
  color: '#1f553d',
};

/**
 * Reduces a site address to an origin that is safe to place in a CSP header.
 * The raw text is checked first because the URL parser silently drops dot segments.
 */
export function normalizeDomain(input: string): string | undefined {
  const value = input.trim();
  if (value.length > 255 || !/^https?:\/\/[\p{L}\p{M}\p{N}.-]+(:\d{1,5})?\/?$/iu.test(value))
    return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (!/^[a-z0-9.-]+$/.test(url.hostname) || !/[a-z0-9]/.test(url.hostname)) return undefined;
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname))
    return undefined;
  return url.origin;
}

const settings = z
  .object({
    enabled: z.boolean(),
    domains: z
      .array(
        z.string().transform((value, context) => {
          const origin = normalizeDomain(value);
          if (!origin) context.addIssue({ code: 'custom', message: 'Invalid domain' });
          return origin ?? '';
        }),
      )
      .max(10),
    title: z.string().trim().min(1).max(60),
    greeting: z.string().trim().min(1).max(300),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .transform((value) => value.toLowerCase()),
  })
  .refine((value) => !value.enabled || value.domains.length > 0);

function present(widget: Widget | undefined) {
  const { enabled, domains, title, greeting, color } = widget ?? defaults;
  const status = !config.openai?.apiKey ? 'unconfigured' : enabled ? 'connected' : 'disconnected';
  return { status, key: widget?.id, enabled, domains, title, greeting, color };
}

const router = Router();
router.get('/', async (_req, res) => {
  res.json(present(await getTenantWidget(res.locals.tenantId)));
});
router.put('/', async (req, res) => {
  const input = settings.safeParse(req.body);
  if (!input.success) {
    res.sendStatus(400);
    return;
  }
  const domains = [...new Set(input.data.domains)];
  res.json(present(await saveWidget(res.locals.tenantId, { ...input.data, domains })));
});
export default router;
