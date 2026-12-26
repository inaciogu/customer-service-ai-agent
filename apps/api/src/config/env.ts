import dotenv from 'dotenv';
import { z } from 'zod';
import path from 'path';

// Load environment variables from .env file
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const defaultChatModel = 'gpt-6-luna';

function isTimezone(value: string) {
  // Intl also accepts fixed offsets, which are not IANA zones and ignore DST.
  if (/^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Define environment variables schema
const configSchema = z.object({
  port: z.string().transform((val) => parseInt(val, 10)),
  environment: z.enum(['development', 'production', 'test']).default('development'),
  databaseUrl: z.string().optional(),
  dataDirectory: z.string(),
  encryptionKey: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
  legacyTenantId: z.string(),
  businessTimezone: z.string().refine(isTimezone, 'Invalid IANA timezone'),
  widgetDailyLimit: z.coerce.number().int().min(0),
  trustProxyHops: z.coerce.number().int().min(0).max(10),

  openai: z.object({
    apiKey: z.string(),
    model: z.string().default(defaultChatModel),
    extractionModel: z.string().default(defaultChatModel),
    embeddingModel: z.string().default('text-embedding-3-small'),
  }),

  gateway: z.object({
    url: z.union([z.string().url(), z.literal('')]),
    webhookSecret: z.union([z.string().min(32), z.literal('')]),
    apiKey: z.string(),
  }),

  whatsapp: z.object({
    token: z.string(),
    phoneNumberId: z.string(),
    verifyToken: z.string(),
    appSecret: z.string(),
  }),

  googleCalendar: z.object({
    clientId: z.string(),
    clientSecret: z.string(),
    redirectUrl: z.string().url(),
  }),

  pinecone: z.object({
    apiKey: z.string(),
    index: z.string(),
  }),

  logging: z.object({
    level: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
    format: z.enum(['json', 'text']).default('text'),
  }),
});

// Parse environment variables
const config = {
  port: process.env.PORT || '3000',
  environment: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL || undefined,
  dataDirectory: path.resolve(__dirname, '../../../../', process.env.DATA_DIRECTORY || '.data'),
  encryptionKey: process.env.INTEGRATION_ENCRYPTION_KEY || undefined,
  legacyTenantId: process.env.LEGACY_TENANT_ID || '',
  businessTimezone: process.env.BUSINESS_TIMEZONE || 'America/Sao_Paulo',
  widgetDailyLimit: process.env.WIDGET_DAILY_LIMIT || '500',
  trustProxyHops: process.env.TRUST_PROXY_HOPS || '0',

  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || undefined,
    extractionModel: process.env.OPENAI_EXTRACTION_MODEL || undefined,
    embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
  },

  gateway: {
    url: process.env.WHATSAPP_GATEWAY_URL || '',
    webhookSecret: process.env.WHATSAPP_GATEWAY_WEBHOOK_SECRET || '',
    apiKey: process.env.WHATSAPP_GATEWAY_API_KEY || '',
  },

  whatsapp: {
    token: process.env.WHATSAPP_TOKEN || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',
    appSecret: process.env.WHATSAPP_APP_SECRET || '',
  },

  googleCalendar: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUrl:
      process.env.GOOGLE_REDIRECT_URL || 'http://localhost:5173/api/auth/google/callback',
  },

  pinecone: {
    apiKey: process.env.PINECONE_API_KEY || '',
    environment: process.env.PINECONE_ENVIRONMENT || '',
    index: process.env.PINECONE_INDEX || '',
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
    format: process.env.LOG_FORMAT || 'json',
  },
};

// Validate config
const validated = configSchema.safeParse(config);

if (!validated.success) {
  console.error('❌ Environment validation failed:');
  console.error(validated.error.format());
  process.exit(1);
}

// Export validated config
export type Config = z.infer<typeof configSchema>;
export default validated.data;
