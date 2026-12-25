import dotenv from 'dotenv'
import pino from 'pino'
import { z } from 'zod'

dotenv.config()

const envSchema = z.object({
  GROQ_API_KEY: z.string().min(1, 'GROQ_API_KEY is required (get a free key at https://console.groq.com/keys)'),
  GROQ_MODEL: z.string().default('openai/gpt-oss-120b'),
  DB_PATH: z.string().default('./data/assistant.db'),
  AUTH_DIR: z.string().default('./auth_info'),
  DEFAULT_TIMEZONE: z.string().default('Asia/Kolkata'),
  BOT_MODE: z.enum(['all', 'mention']).default('all'),
  BOT_PREFIX: z.string().default('@bot'),
  AUTO_PAUSE_MINUTES: z.coerce.number().int().min(0).default(30),
  PORT: z.coerce.number().int().positive().default(3000),
  OPEN_BROWSER: z.string().default('true').transform(v => v.toLowerCase() === 'true'),
  WHATSAPP_ENABLED: z.string().default('true').transform(v => v.toLowerCase() === 'true'),
  WHATSAPP_PROVIDER: z.enum(['baileys', 'meta']).default('baileys'),
  META_ACCESS_TOKEN: z.string().optional(),
  META_PHONE_NUMBER_ID: z.string().optional(),
  META_VERIFY_TOKEN: z.string().default('whatsapp_verify_token'),
  META_APP_SECRET: z.string().optional(),
  META_DISPLAY_PHONE_NUMBER: z.string().optional(),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(15),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info')
})

export type AppEnv = z.infer<typeof envSchema>

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source)
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map(issue => `- ${issue.path.join('.')}: ${issue.message}`)
      .join('\n')
    throw new Error(`Invalid environment configuration:\n${issues}`)
  }
  return parsed.data
}

export function createLogger(level: AppEnv['LOG_LEVEL'] = 'info') {
  return pino({ level })
}
