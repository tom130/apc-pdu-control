// Must stay the first import: sets up error reporting before the app loads.
import { flushSentry, isRouteServerError, reportError } from './utils/sentry';
import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import { swagger } from '@elysiajs/swagger';
import { db } from './db';
import { backfillSnapshot } from './db/backfill';
import { pduRoutes } from './routes/pdu.routes';
import { outletRoutes } from './routes/outlet.routes';
import { metricsRoutes } from './routes/metrics.routes';
import { systemRoutes } from './routes/system.routes';
import { apiKeysRoutes } from './routes/api-keys.routes';
import { scheduleRoutes } from './routes/schedule.routes';
import { m2mRoutes } from './routes/m2m.routes';
import { sentryTunnelRoutes } from './routes/sentry-tunnel.routes';
import { websocketHandler } from './services/websocket.service';
import { SchedulerService } from './services/scheduler.service';
import { SNMPService } from './services/snmp.service';
import { StateManager } from './services/state-manager.service';
import { logger } from './utils/logger';

const port = process.env.PORT || 3001;
const host = process.env.HOST || '0.0.0.0';

// Initialize services
const snmpService = new SNMPService();
const stateManager = new StateManager(db, snmpService);
const schedulerService = new SchedulerService(db, snmpService, stateManager);
// PrometheusService is a singleton and will be initialized on first use

// Create Elysia app
const app = new Elysia()
  // Report errors that routes throw. Registered first so it covers every route,
  // and after the response, so it doesn't change what the client gets.
  .onAfterResponse((context) => {
    if (isRouteServerError(context)) reportError(context.error, { route: context.route });
  })
  .use(cors({
    origin: true,
    credentials: true,
  }))
  .use(swagger({
    documentation: {
      info: {
        title: 'APC PDU API',
        version: '1.0.0',
        description: 'API for controlling APC Switched Rack PDUs',
      },
    },
  }))
  // WebSocket endpoint
  .ws('/ws', websocketHandler)
  // Store services in context
  .decorate('db', db)
  .decorate('snmpService', snmpService)
  .decorate('stateManager', stateManager)
  // Health check
  .get('/health', () => ({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  }))
  // Prometheus metrics endpoint (outside /api group)
  .get('/metrics', async ({ set }) => {
    try {
      // Check if Prometheus metrics are enabled
      if (process.env.PROMETHEUS_ENABLED === 'false') {
        set.status = 404;
        return 'Prometheus metrics are disabled';
      }
      
      const { PrometheusService } = await import('./services/prometheus.service');
      const prometheusService = PrometheusService.getInstance();
      
      // Set appropriate content type
      set.headers['content-type'] = prometheusService.getContentType();
      
      // Return metrics in Prometheus format
      const metrics = await prometheusService.getMetrics();
      
      return metrics;
    } catch (error: any) {
      logger.error({ error: error.message }, 'Failed to generate Prometheus metrics');
      reportError(error, { task: 'metrics-endpoint' });
      set.status = 500;
      return 'Failed to generate metrics';
    }
  })
  // API routes
  .group('/api', (app) =>
    app
      .use(pduRoutes)
      .use(outletRoutes)
      .use(metricsRoutes)
      .use(systemRoutes)
      .use(apiKeysRoutes)
      .use(scheduleRoutes)
      .use(sentryTunnelRoutes())
  )
  // M2M API routes (with authentication)
  .use(m2mRoutes)
  // Error handling
  .onError(({ code, error, set }) => {
    logger.error({ code, error: error.message }, 'Request error');
    
    if (code === 'VALIDATION') {
      set.status = 400;
      return {
        error: 'Validation Error',
        message: error.message,
      };
    }
    
    if (code === 'NOT_FOUND') {
      set.status = 404;
      return {
        error: 'Not Found',
        message: 'The requested resource was not found',
      };
    }
    
    set.status = 500;
    return {
      error: 'Internal Server Error',
      message: process.env.NODE_ENV === 'development' ? error.message : 'An error occurred',
    };
  });

app.listen({
  port,
  hostname: host,
});

// Start background services
try {
  const backfilledSnapshots = await backfillSnapshot(db);
  logger.info({ count: backfilledSnapshots }, 'Restore snapshot backfill completed');
} catch (error: any) {
  logger.error({ error: error.message }, 'Restore snapshot backfill failed');
  reportError(error, { task: 'backfill' });
}

schedulerService.start();

logger.info(`🚀 APC PDU API is running at http://${host}:${port}`);
logger.info(`📚 Swagger documentation at http://${host}:${port}/swagger`);

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully...');
  schedulerService.stop();
  await app.stop();
  await flushSentry();
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully...');
  schedulerService.stop();
  await app.stop();
  await flushSentry();
  process.exit(0);
});
