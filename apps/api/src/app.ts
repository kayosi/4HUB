import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import type { Db } from './db/index.js';
import { randomUUID } from 'node:crypto';
import { AppError, forbidden } from './errors.js';
import { mapInfrastructureError } from './errorMap.js';
import { createBrevoMailer, createLogMailer, type Mailer } from './lib/mailer.js';
import { requestSerializer } from './lib/logging.js';
import authPlugin from './plugins/auth.js';
import webPlugin from './plugins/web.js';
import { adminResourceRoutes, resourceRoutes, trainingRequestRoutes } from './routes/resources.js';
import authRoutes from './routes/auth.js';
import meRoutes from './routes/me.js';
import { adminRoutes, memberRoutes, moderationRoutes } from './routes/areas.js';
import multipart from '@fastify/multipart';
import { LocalDiskStorage, type FileStorage } from './storage/index.js';
import signalRoutes, { commentRoutes } from './routes/signals.js';
import adminPlatformRoutes from './routes/adminPlatform.js';
import adminAnalyticsRoutes from './routes/adminAnalytics.js';
import adminSignalRoutes from './routes/adminSignals.js';
import { BillingService } from './billing/service.js';
import { createRegistry, type ProviderRegistry } from './billing/providers/registry.js';
import type { FetchLike } from './billing/providers/types.js';
import billingRoutes from './routes/billing.js';
import webhookRoutes from './routes/webhooks.js';
import sandboxRoutes from './routes/sandbox.js';
import adminBillingRoutes from './routes/adminBilling.js';
import roomRoutes, { staffRoomRoutes } from './routes/rooms.js';
import messageRoutes from './routes/messages.js';
import { adminRestrictionRoutes, moderationQueueRoutes } from './routes/moderation.js';
import notificationRoutes, { adminNotificationRoutes } from './routes/notifications.js';
import marketplaceRoutes, { adminMarketplaceRoutes } from './routes/marketplace.js';
import marketplacePurchaseRoutes from './routes/marketplacePurchases.js';
import marketplaceFileRoutes from './routes/marketplaceFiles.js';
import { MarketplacePurchases, PurchaseSettlement } from './marketplace/purchaseService.js';
import { MarketplaceLicenses } from './marketplace/licenseService.js';
import performanceRoutes from './routes/performance.js';
import { MarketplaceReviews } from './marketplace/reviewService.js';
import { reviewRoutes, staffReviewRoutes } from './routes/marketplaceReviews.js';
import { MarketplaceVersions } from './marketplace/versionService.js';
import { adminVersionRoutes, memberVersionRoutes } from './routes/marketplaceVersions.js';
import journalRoutes from './routes/journal.js';
import licenseRoutes, { adminLicenseRoutes, memberLicenseRoutes } from './routes/licenses.js';
import { EventBus } from './events.js';
import { NotificationService } from './notifications/service.js';
import { registerNotificationHandlers } from './notifications/handlers.js';
import { ChatHub } from './chat/hub.js';
import { WriteLimiter } from './chat/limiter.js';
import { adminAiRoutes, aiRoutes } from './routes/ai.js';
import { adminSocialRoutes, socialRoutes } from './routes/social.js';
import { AiService } from './ai/service.js';
import { AnthropicProvider, type AiProvider } from './ai/provider.js';
import { academyRoutes, certificateRoutes } from './routes/academy.js';
import adminAcademyRoutes from './routes/adminAcademy.js';
import { httpBridge, type Mt5Gateway } from './academy/mt5.js';
import './types.js';

export interface AppDeps {
  config: Config;
  db: Db;
  mailer?: Mailer;
  storage?: FileStorage;
  clock?: () => Date;
  /** Override for tests; defaults to the providers named in PAYMENT_PROVIDERS. */
  providers?: ProviderRegistry;
  http?: FetchLike;
  /** Override for tests; null means "not configured". Defaults to the provider configured in the environment. */
  ai?: AiProvider | null;
  /** Override for tests; null means "not configured". Defaults to the MT5 bridge named in the environment. */
  mt5?: Mt5Gateway | null;
}

export async function buildApp({ config, db, mailer, storage, clock, providers, http, ai, mt5 }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-paystack-signature"]', 'req.headers["x-mock-signature"]', 'res.headers["set-cookie"]', '*.password', '*.investorPassword', '*.phoneNumber', 'req.query.token'],
      // Fastify logs the full request URL, so credentials passed in the query string (the M-Pesa callback token) are masked here.
      serializers: { req: requestSerializer },
    },
    trustProxy: config.NODE_ENV === 'production',
    bodyLimit: 100_000,
    // Every request gets an unguessable id. It is in the log lines and in every error reply, so a report can be matched to its cause.
    genReqId: () => randomUUID(),
  });
  app.addHook('onRequest', async (req, reply) => { reply.header('X-Request-Id', req.id); });

  app.decorate('config', config);
  app.decorate('db', db);
  app.decorate('mailer', mailer ?? (config.BREVO_API_KEY
    ? createBrevoMailer({ apiKey: config.BREVO_API_KEY, from: config.EMAIL_FROM!, fromName: config.EMAIL_FROM_NAME, webUrl: config.WEB_PUBLIC_URL, ttlMinutes: config.PASSWORD_RESET_TTL_MINUTES })
    : createLogMailer(app.log, config.NODE_ENV === 'production')));

  const now = clock ?? (() => new Date());
  app.decorate('now', now);
  const registry = providers ?? createRegistry(config, (http ?? (fetch as unknown as FetchLike)), now);
  // Business code announces what happened; notifications (and anything else later) listen. See events.ts.
  const events = new EventBus(app.log);
  app.decorate('events', events);
  const licenses = new MarketplaceLicenses(db, now);
  app.decorate('versions', new MarketplaceVersions(db, now));
  app.decorate('reviews', new MarketplaceReviews(db, now));
  app.decorate('licenses', licenses);
  const billing = new BillingService(db, registry, {
    graceDays: config.SUBSCRIPTION_GRACE_DAYS, webPublicUrl: config.WEB_PUBLIC_URL, apiPublicUrl: config.API_PUBLIC_URL,
  }, now, app.log, events, new PurchaseSettlement(licenses));
  app.decorate('billing', billing);
  app.decorate('purchases', new MarketplacePurchases(db, billing, {
    pendingWindowMs: config.MARKETPLACE_PENDING_MINUTES * 60_000, downloadsPerDay: config.MARKETPLACE_DOWNLOADS_PER_DAY,
  }, now, licenses));
  const notifications = new NotificationService(db, billing, now, {
    graceDays: config.SUBSCRIPTION_GRACE_DAYS, expiryNoticeDays: config.NOTIFICATION_EXPIRY_NOTICE_DAYS,
  }, app.log);
  app.decorate('notifications', notifications);
  registerNotificationHandlers(events, notifications, db);
  app.decorate('storage', storage ?? new LocalDiskStorage(config.UPLOAD_DIR));
  app.decorate('chatHub', new ChatHub());
  app.decorate('chatLimiter', new WriteLimiter(config.CHAT_WRITES_PER_MINUTE, 60_000, now));
  const aiProvider = ai !== undefined ? ai : config.ANTHROPIC_API_KEY
    ? new AnthropicProvider({ apiKey: config.ANTHROPIC_API_KEY, model: config.AI_MODEL, maxTokens: config.AI_MAX_TOKENS, effort: config.AI_EFFORT, timeoutMs: config.AI_TIMEOUT_MS })
    : null;
  app.decorate('ai', new AiService(db, aiProvider, config, now, app.log));
  app.decorate('mt5', {
    gateway: mt5 !== undefined ? mt5 : config.MT5_BRIDGE_URL ? httpBridge(config.MT5_BRIDGE_URL, config.MT5_BRIDGE_TOKEN!) : null,
    key: config.MT5_CREDENTIAL_KEY,
  });
  // Open live streams would otherwise keep the HTTP server from closing.
  app.addHook('preClose', async () => app.chatHub.closeAll());

  // Same policy as helmet's default, plus exactly what the Resources page needs from YouTube: preview images, and the privacy-enhanced player
  // (loaded only after a visitor presses play). Nothing else is widened.
  await app.register(helmet, { contentSecurityPolicy: { useDefaults: true, directives: {
    'img-src': ["'self'", 'data:', 'https://i.ytimg.com'],
    // YouTube's privacy-enhanced player (Resources) and TradingView's Advanced Chart widget (Markets). The chart's web component script is loaded
    // from the widget host and renders its chart in an iframe from the widget hosts. Nothing else is opened up (no wildcard, no tradingview.com).
    'script-src': ["'self'", 'https://widgets.tradingview-widget.com'],
    'frame-src': ['https://www.youtube-nocookie.com', 'https://www.tradingview-widget.com', 'https://widgets.tradingview-widget.com'],
  } } });
  await app.register(cors, { origin: config.WEB_ORIGIN, credentials: true });
  await app.register(cookie);
  // The built web app, when configured. Deliberately BEFORE the rate limiter, the CSRF hook and the session plugin below (see plugins/web.ts).
  if (config.WEB_DIST_DIR) await app.register(webPlugin, { root: config.WEB_DIST_DIR });
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 5, fields: 5, parts: 12 } });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  // CSRF defence in depth (alongside SameSite=Lax): browsers always send Origin on
  // cross-site state-changing requests, so reject any that is not our web origin.
  app.addHook('onRequest', async (req) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && origin !== config.WEB_ORIGIN) throw forbidden('Cross-origin request rejected');
    }
  });

  await app.register(authPlugin);

  app.setErrorHandler((err, req, reply) => {
    const send = (status: number, code: string, message: string, details?: unknown) =>
      reply.code(status).send({ error: { code, message, details, requestId: req.id } });
    if (err instanceof AppError) return send(err.statusCode, err.code, err.message, err.details);
    if (err instanceof ZodError) {
      const details: Record<string, string> = {};
      for (const i of err.issues) details[i.path.join('.') || 'form'] ??= i.message;
      return send(400, 'BAD_REQUEST', 'Some details need attention. Check the highlighted fields.', details);
    }
    const mapped = mapInfrastructureError(err);
    if (mapped) {
      req.log.error({ err, errorCode: mapped.code }, 'Request failed');
      return send(mapped.status, mapped.code, mapped.message);
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      req.log.error({ err }, 'Unhandled error');
      return send(500, 'INTERNAL', 'The server hit an unexpected problem. Please try again, and quote the reference if it keeps happening.');
    }
    if (status === 429) return send(429, 'RATE_LIMITED', 'Too many attempts in a short time. Wait a minute, then try again.');
    if (status === 413) return send(413, 'PAYLOAD_TOO_LARGE', 'That upload is larger than allowed. Choose a smaller file.');
    return send(status, 'BAD_REQUEST', (err as Error).message);
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found' } }),
  );

  await app.register(
    async (api) => {
      // Readiness, not just liveness: a server that cannot reach its database must not look healthy to a load balancer or a deploy check.
      api.get('/health', async (_req, reply) => {
        let timer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([db.query('select 1'), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('database check timed out')), 3000); })]);
          return { status: 'ok' };
        } catch (err) {
          app.log.error({ err }, 'health check: database unavailable');
          return reply.code(503).send({ status: 'unavailable' });
        } finally {
          clearTimeout(timer);
        }
      });
      await api.register(authRoutes, { prefix: '/auth' });
      await api.register(meRoutes, { prefix: '/me' });
      await api.register(memberRoutes, { prefix: '/member' });
      await api.register(moderationRoutes, { prefix: '/moderation' });
      await api.register(signalRoutes, { prefix: '/signals' });
      await api.register(commentRoutes, { prefix: '/comments' });
      await api.register(billingRoutes, { prefix: '/billing' });
      await api.register(webhookRoutes, { prefix: '/webhooks/payments' });
      // The sandbox "provider" exists only outside production and only when explicitly enabled.
      if (config.NODE_ENV !== 'production' && registry.get('mock')) await api.register(sandboxRoutes, { prefix: '/billing/sandbox' });
      await api.register(adminRoutes, { prefix: '/admin' });
      await api.register(adminBillingRoutes, { prefix: '/admin' });
      await api.register(adminPlatformRoutes, { prefix: '/admin' });
      await api.register(adminAnalyticsRoutes, { prefix: '/admin/analytics' });
      await api.register(adminSignalRoutes, { prefix: '/admin/signals' });
      await api.register(roomRoutes, { prefix: '/rooms' });
      await api.register(messageRoutes, { prefix: '/rooms' });
      await api.register(staffRoomRoutes, { prefix: '/staff/rooms' });
      await api.register(moderationQueueRoutes, { prefix: '/moderation' });
      await api.register(adminRestrictionRoutes, { prefix: '/admin' });
      await api.register(notificationRoutes, { prefix: '/notifications' });
      await api.register(adminNotificationRoutes, { prefix: '/admin' });
      await api.register(marketplaceRoutes, { prefix: '/marketplace' });
      await api.register(marketplacePurchaseRoutes, { prefix: '/marketplace' });
      await api.register(memberLicenseRoutes, { prefix: '/marketplace' });
      await api.register(memberVersionRoutes, { prefix: '/marketplace' });
      await api.register(reviewRoutes, { prefix: '/marketplace' });
      await api.register(performanceRoutes, { prefix: '/performance' });
      await api.register(journalRoutes, { prefix: '/journal' });
      await api.register(resourceRoutes, { prefix: '/resources' });
      await api.register(trainingRequestRoutes, { prefix: '/training-requests' });
      await api.register(adminResourceRoutes, { prefix: '/admin' });
      await api.register(staffReviewRoutes, { prefix: '/staff/marketplace' });
      await api.register(licenseRoutes, { prefix: '/licenses' });
      await api.register(adminMarketplaceRoutes, { prefix: '/admin/marketplace' });
      await api.register(marketplaceFileRoutes, { prefix: '/admin/marketplace' });
      await api.register(adminLicenseRoutes, { prefix: '/admin/marketplace' });
      await api.register(adminVersionRoutes, { prefix: '/admin/marketplace' });
      await api.register(aiRoutes, { prefix: '/ai' });
      await api.register(socialRoutes);
      await api.register(adminSocialRoutes, { prefix: '/admin' });
      await api.register(adminAiRoutes, { prefix: '/admin' });
      await api.register(academyRoutes, { prefix: '/academy' });
      await api.register(certificateRoutes, { prefix: '/certificates' });
      await api.register(adminAcademyRoutes, { prefix: '/admin/academy' });
      // Future modules (bots, copy-trading, chat) register here as new route plugins.
    },
    { prefix: '/api' },
  );

  return app;
}
