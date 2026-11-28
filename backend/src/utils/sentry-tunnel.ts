// Relays browser error reports to GlitchTip. GlitchTip only accepts events
// in-cluster (Authelia guards its Ingress), so the frontend posts Sentry
// envelopes here and the API forwards them to the in-cluster Service.

type ParsedDsn = {
  publicKey: string;
  projectId: string;
  envelopeUrl: string;
};

export function parseDsn(dsn: string): ParsedDsn | null {
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  const segments = url.pathname.split('/');
  const projectId = segments.pop();
  const publicKey = url.username;
  if (!publicKey || !projectId) return null;

  const prefix = segments.join('/');
  return {
    publicKey,
    projectId,
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/?sentry_key=${publicKey}`,
  };
}

type TunnelResult = { status: number };

const FORWARD_TIMEOUT_MS = 10_000;

// Only envelopes for the configured project and key are forwarded, and always
// to the configured host, so the endpoint cannot be used to post anywhere else.
export function createSentryTunnel(
  tunnelDsn: string,
  fetchImpl: typeof fetch = fetch
): (envelope: string) => Promise<TunnelResult> {
  const target = parseDsn(tunnelDsn);
  if (!target) throw new Error('SENTRY_TUNNEL_DSN is not a valid DSN');

  return async (envelope) => {
    let headerDsn: unknown;
    try {
      headerDsn = JSON.parse(envelope.split('\n', 1)[0]).dsn;
    } catch {
      return { status: 400 };
    }
    if (typeof headerDsn !== 'string') return { status: 400 };

    const source = parseDsn(headerDsn);
    if (source?.publicKey !== target.publicKey || source.projectId !== target.projectId) {
      return { status: 403 };
    }

    try {
      const response = await fetchImpl(target.envelopeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-sentry-envelope' },
        body: envelope,
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
      return { status: response.status };
    } catch {
      return { status: 502 };
    }
  };
}
