import dotenv from 'dotenv';
import { z } from 'zod';
import path from 'path';

// Load environment variables from .env file
dotenv.config();

// Define environment variables schema
const configSchema = z.object({
  port: z.string().transform(val => parseInt(val, 10)),
  environment: z.enum(['development', 'production', 'test']).default('development'),
  apiKey: z.string().min(16),
  
  openai: z.object({
    apiKey: z.string().min(1),
    model: z.string().default('gpt-4-turbo'),
    embeddingModel: z.string().default('text-embedding-3-small'),
  }),
  
  whatsapp: z.object({
    token: z.string().min(1),
    phoneNumberId: z.string().min(1),
    verifyToken: z.string().min(1),
  }),
  
  googleCalendar: z.object({
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    apiKey: z.string().min(1),
    redirectUrl: z.string().url(),
    calendarId: z.string().min(1),
  }),
  
  pinecone: z.object({
    apiKey: z.string().min(1),
    index: z.string().min(1),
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
  apiKey: process.env.API_KEY || '',
  
  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || 'gpt-4-turbo',
    embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
  },
  
  whatsapp: {
    token: process.env.WHATSAPP_TOKEN || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',
  },
  
  googleCalendar: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    apiKey: process.env.GOOGLE_API_KEY || '',
    redirectUrl: process.env.GOOGLE_REDIRECT_URL || 'http://localhost:3000/auth/google/callback',
    calendarId: process.env.GOOGLE_CALENDAR_ID || '',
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