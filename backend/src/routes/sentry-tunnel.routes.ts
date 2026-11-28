import { Elysia } from 'elysia';
import { createSentryTunnel } from '../utils/sentry-tunnel';
import { logger } from '../utils/logger';

const MAX_ENVELOPE_BYTES = 1024 * 1024;

// POST /api/sentry-tunnel: browser error reports, relayed to GlitchTip. Off
// unless SENTRY_TUNNEL_DSN (the frontend project's DSN, in-cluster host) is set.
export function sentryTunnelRoutes(tunnelDsn = process.env.SENTRY_TUNNEL_DSN) {
  const routes = new Elysia();
  if (!tunnelDsn) return routes;

  let tunnel: ReturnType<typeof createSentryTunnel>;
  try {
    tunnel = createSentryTunnel(tunnelDsn);
  } catch (error: any) {
    // A bad DSN must not keep the PDU API from starting.
    logger.error({ error: error.message }, 'Browser error relay disabled');
    return routes;
  }

  return routes.post(
    '/sentry-tunnel',
    async ({ request, set }) => {
      const envelope = await request.text();
      set.status = envelope.length > MAX_ENVELOPE_BYTES ? 413 : (await tunnel(envelope)).status;
      return '';
    },
    { parse: 'none' }
  );
}
