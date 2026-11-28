import * as Sentry from '@sentry/react';
import type { RootOptions } from 'react-dom/client';

const dsn = import.meta.env.VITE_SENTRY_DSN;
const apiBaseUrl = import.meta.env.VITE_API_URL || '/api';

// Error reporting to GlitchTip. Off unless VITE_SENTRY_DSN is set at build
// time. GlitchTip only accepts events in-cluster, so reports go through the
// backend's relay (/api/sentry-tunnel), which forwards them to the Service.
export function initSentry() {
  if (!dsn) return;
  Sentry.init({
    dsn,
    tunnel: `${apiBaseUrl}/sentry-tunnel`,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE || undefined,
    // GlitchTip drops sessions, so don't send them. Console breadcrumbs would
    // carry whatever is logged, e.g. an API error with its request and
    // response, which can hold SNMP credentials.
    integrations: (defaults) =>
      defaults.filter((integration) => !['BrowserSession', 'Console'].includes(integration.name)),
    // PDU settings carry SNMP credentials: collect no request data. The
    // browser and OS are kept for triage.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { allow: ['User-Agent'] },
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
    },
  });
}

// Reports errors React catches during rendering, with the component stack.
// Only set when reporting is on, so React keeps its own handling otherwise.
export function sentryRootOptions(): RootOptions {
  if (!dsn) return {};
  return {
    onUncaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
      // React logs uncaught errors by default; keep that.
      console.error(error, errorInfo.componentStack);
    }),
  };
}
