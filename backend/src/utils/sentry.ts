import * as Sentry from '@sentry/bun';

// Error reporting to GlitchTip (Sentry protocol). Off unless SENTRY_DSN is set,
// so local development and tests are unaffected. The SDK reads SENTRY_DSN,
// SENTRY_ENVIRONMENT and SENTRY_RELEASE from the environment; the Docker image
// sets SENTRY_RELEASE to the commit.
//
// index.ts imports this module first, so the SDK is set up before the rest of
// the app loads.
const enabled = Boolean(process.env.SENTRY_DSN);

// Left out of the defaults: GlitchTip drops sessions; console breadcrumbs keep
// the logged values, which could hold SNMP credentials (the app logs through
// pino, not the console); and the app runs on Elysia, not on one of these
// frameworks, whose hooks need module injection and warn at start-up without it.
const EXCLUDED_INTEGRATIONS = new Set([
  'ProcessSession',
  'Console',
  'Express',
  'Fastify',
  'Hapi',
  'Hono',
  'Koa',
  'Nitro',
]);

if (enabled) {
  Sentry.init({
    integrations: (defaults) => [
      ...defaults.filter((integration) => !EXCLUDED_INTEGRATIONS.has(integration.name)),
      // No request sessions either.
      Sentry.bunServerIntegration({ sessions: false }),
      // Bun exits on an unhandled rejection. The SDK's default only warns,
      // which would keep a broken process running; keep Bun's behaviour.
      Sentry.onUnhandledRejectionIntegration({ mode: 'strict' }),
    ],
    // No tracing, so the runtime module instrumentation for spans isn't needed.
    enableRuntimeChannelInjection: false,
    // PDU requests and rows carry SNMP credentials: collect no request data
    // and no local variables, only the method and the URL without its query.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
      queues: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    },
  });
}

/**
 * Sends an error to GlitchTip. Tags are for ids and short labels only: never
 * pass a PDU row or request data, which hold SNMP credentials.
 */
export function reportError(error: unknown, tags: Record<string, string> = {}) {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    scope.setTags(tags);
    Sentry.captureException(error);
  });
}

/**
 * Whether Elysia answered a request with a 5xx because a route threw. Meant
 * for `onAfterResponse`, which runs after the response is sent, so reporting
 * there leaves the response unchanged. Elysia puts the thrown error on
 * `error`; otherwise `error` is its response helper. 4xx answers (validation,
 * not found, a status the handler picked before throwing) are left out.
 */
export function isRouteServerError(context: { error: unknown; set: { status?: unknown } }) {
  return context.error instanceof Error && Number(context.set.status) >= 500;
}

export function flushSentry(timeoutMs = 2000) {
  return Sentry.flush(timeoutMs);
}
