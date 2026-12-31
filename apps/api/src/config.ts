import { z } from 'zod';
import { SUPPORTED_CURRENCIES } from './billing/tiers.js';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(14),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(30),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  UPLOAD_DIR: z.string().default('.data/uploads'),
  /** Optional: folder of the built web app (apps/web/dist). When set, the API also serves the web app, so one service runs on one origin. */
  WEB_DIST_DIR: z.string().optional().transform((v) => v?.trim() || undefined),
  MAX_UPLOAD_MB: z.coerce.number().positive().max(20).default(5),
  PAYMENT_PROVIDERS: z.string().default('').transform((v) => v.split(',').map((x) => x.trim()).filter(Boolean)),
  /** Max checkout/verify attempts per minute per IP. */
  BILLING_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  SUBSCRIPTION_GRACE_DAYS: z.coerce.number().int().min(0).max(30).default(3),
  /** Public URL of the web app (checkout return pages) and of this API (provider callbacks). */
  WEB_PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  MOCK_PROVIDER_SECRET: z.string().min(8).default('dev-only-sandbox-secret'),
  MPESA_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  MPESA_CONSUMER_KEY: z.string().optional(),
  MPESA_CONSUMER_SECRET: z.string().optional(),
  MPESA_SHORTCODE: z.string().optional(),
  MPESA_PASSKEY: z.string().optional(),
  MPESA_CALLBACK_TOKEN: z.string().min(16).optional(),
  PAYSTACK_SECRET_KEY: z.string().optional(),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  /** Marketplace catalogue prices are all in this one currency, so sorting and price filters compare like with like. */
  MARKETPLACE_CURRENCY: z.enum(SUPPORTED_CURRENCIES).default('KES'),
  /** Marketplace product files: largest accepted upload, download limits, and how long an unfinished payment blocks a second checkout. */
  MARKETPLACE_FILE_MAX_MB: z.coerce.number().positive().max(100).default(25),
  MARKETPLACE_DOWNLOADS_PER_DAY: z.coerce.number().int().positive().default(20),
  MARKETPLACE_DOWNLOADS_PER_MINUTE: z.coerce.number().int().positive().default(20),
  /** Licence checks per minute per client address on the public validation endpoint (bots call it; people do not). */
  LICENSE_VALIDATIONS_PER_MINUTE: z.coerce.number().int().positive().default(60),
  /** Review submissions and edits per minute per client address. */
  REVIEW_WRITES_PER_MINUTE: z.coerce.number().int().positive().default(10),
  /** Requests per minute per client address for the public track-record endpoints. */
  /** Training requests from one address per hour (the form is open to visitors). */
  TRAINING_REQUESTS_PER_HOUR: z.coerce.number().int().positive().default(5),
  PERFORMANCE_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(60),
  MARKETPLACE_PENDING_MINUTES: z.coerce.number().int().positive().max(1440).default(15),
  /** Notifications: how often the subscription expiry sweep runs (milliseconds; 0 turns the timer off), and how early the reminder goes out. */
  NOTIFICATION_SWEEP_MS: z.coerce.number().int().min(0).default(900_000),
  NOTIFICATION_EXPIRY_NOTICE_DAYS: z.coerce.number().int().min(1).max(30).default(3),
  /** Message reports per person: a burst limit and a daily cap, so reporting cannot be used to harass or flood the queue. */
  REPORTS_PER_HOUR: z.coerce.number().int().positive().default(10),
  REPORTS_PER_DAY: z.coerce.number().int().positive().default(30),
  /** Community chat: sends, edits and deletes per user per minute. */
  CHAT_WRITES_PER_MINUTE: z.coerce.number().int().positive().default(20),
  /** Concurrent live-update streams (browser tabs) per user. */
  CHAT_MAX_STREAMS_PER_USER: z.coerce.number().int().positive().default(5),
  /** How often an open stream re-checks the viewer's session and room access, and sends a keep-alive. */
  CHAT_STREAM_RECHECK_MS: z.coerce.number().int().min(50).default(20_000),
  /** 4HUB AI. Without a key the feature reports that it is not switched on; nothing is simulated. */
  ANTHROPIC_API_KEY: z.string().optional().transform((v) => v?.trim() || undefined),
  AI_MODEL: z.string().min(1).default('claude-sonnet-5-6'),
  AI_EFFORT: z.enum(['low', 'medium', 'high']).default('low'),
  /** Upper bound per answer, including the model's thinking. */
  AI_MAX_TOKENS: z.coerce.number().int().min(1000).max(32_000).default(8000),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180_000).default(90_000),
  /** Daily allowances per member, reset at 00:00 UTC. */
  AI_FREE_DAILY_LIMIT: z.coerce.number().int().min(0).max(1000).default(5),
  AI_PREMIUM_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(50),
  AI_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(6),
  AI_IMAGE_MAX_MB: z.coerce.number().positive().max(7).default(5),
  AI_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  /** Demo Challenge: the read-only MT5 bridge (see docs/trading-academy.md). Set all three or none. */
  MT5_BRIDGE_URL: z.string().optional().transform((v) => v?.trim() || undefined).pipe(z.string().url().optional()),
  MT5_BRIDGE_TOKEN: z.string().optional().transform((v) => v?.trim() || undefined),
  /** 32 random bytes, base64. Encrypts investor passwords at rest. */
  MT5_CREDENTIAL_KEY: z.string().optional().transform((v) => v?.trim() || undefined).refine((v) => v === undefined || Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64 encoded'),
  /** How often running challenges are synchronised (milliseconds; 0 turns the timer off). */
  MT5_SYNC_MS: z.coerce.number().int().min(0).default(300_000),
  /** Password-reset email (Brevo). Without a key no email is sent and the website says so. */
  BREVO_API_KEY: z.string().optional().transform((v) => v?.trim() || undefined),
  /** A sender address verified in Brevo. Required when BREVO_API_KEY is set. */
  EMAIL_FROM: z.string().optional().transform((v) => v?.trim() || undefined).pipe(z.string().email().optional()),
  EMAIL_FROM_NAME: z.string().trim().min(1).default('4Hub Trading Lab'),
  })
  .superRefine((c, ctx) => {
    if (c.BREVO_API_KEY && !c.EMAIL_FROM) ctx.addIssue({ code: 'custom', path: ['EMAIL_FROM'], message: 'is required when BREVO_API_KEY is set' });
    if (c.MT5_BRIDGE_URL && (!c.MT5_BRIDGE_TOKEN || !c.MT5_CREDENTIAL_KEY)) ctx.addIssue({ code: 'custom', path: ['MT5_BRIDGE_URL'], message: 'needs MT5_BRIDGE_TOKEN and MT5_CREDENTIAL_KEY too' });
    if (c.NODE_ENV !== 'production') return;
    if (c.MT5_BRIDGE_URL && !c.MT5_BRIDGE_URL.startsWith('https://')) ctx.addIssue({ code: 'custom', path: ['MT5_BRIDGE_URL'], message: 'must be an https:// address in production' });
    if (c.PAYMENT_PROVIDERS.includes('mock'))
      ctx.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDERS'], message: 'the sandbox provider "mock" is not allowed in production' });
    // The three public addresses must be the real https addresses: cookies are Secure, payment providers only call https callbacks, and a
    // WEB_ORIGIN left at the development default makes the browser origin check refuse every sign-in and every other write.
    for (const key of ['WEB_ORIGIN', 'WEB_PUBLIC_URL', 'API_PUBLIC_URL'] as const) {
      const u = new URL(c[key]);
      if (u.protocol !== 'https:') ctx.addIssue({ code: 'custom', path: [key], message: 'must be an https:// address in production' });
      else if (['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(u.hostname)) ctx.addIssue({ code: 'custom', path: [key], message: 'must be the public address, not localhost, in production' });
    }
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}
