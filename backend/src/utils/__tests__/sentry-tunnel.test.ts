import { describe, expect, it, mock } from 'bun:test';
import { createSentryTunnel, parseDsn } from '../sentry-tunnel';
import { sentryTunnelRoutes } from '../../routes/sentry-tunnel.routes';

const TUNNEL_DSN = 'http://f90718cce6eb40b3b8a19a4b04f60c5a@glitchtip-web.glitchtip.svc.cluster.local/3';
const BROWSER_DSN = 'https://f90718cce6eb40b3b8a19a4b04f60c5a@glitchtip.tomaskrbec.cz/3';
const ENVELOPE_URL =
  'http://glitchtip-web.glitchtip.svc.cluster.local/api/3/envelope/?sentry_key=f90718cce6eb40b3b8a19a4b04f60c5a';

const envelope = (dsn: string | undefined) =>
  [
    JSON.stringify({ event_id: 'abc', ...(dsn ? { dsn } : {}) }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify({ message: 'boom' }),
  ].join('\n');

const okFetch = () => mock(async (..._args: Parameters<typeof fetch>) => new Response('{}', { status: 200 }));

describe('parseDsn', () => {
  it('splits a DSN into key, project and envelope URL', () => {
    expect(parseDsn(TUNNEL_DSN)).toEqual({
      publicKey: 'f90718cce6eb40b3b8a19a4b04f60c5a',
      projectId: '3',
      envelopeUrl: ENVELOPE_URL,
    });
  });

  it('keeps a path prefix', () => {
    expect(parseDsn('https://key@example.com/sentry/7')?.envelopeUrl).toBe(
      'https://example.com/sentry/api/7/envelope/?sentry_key=key'
    );
  });

  it('rejects malformed DSNs', () => {
    expect(parseDsn('not a url')).toBeNull();
    expect(parseDsn('https://example.com/3')).toBeNull();
    expect(parseDsn('https://key@example.com/')).toBeNull();
  });
});

describe('createSentryTunnel', () => {
  it('forwards an envelope for the configured project to the in-cluster host', async () => {
    const fetchImpl = okFetch();
    const tunnel = createSentryTunnel(TUNNEL_DSN, fetchImpl as unknown as typeof fetch);
    const body = envelope(BROWSER_DSN);

    expect(await tunnel(body)).toEqual({ status: 200 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(ENVELOPE_URL);
    expect(init).toMatchObject({ method: 'POST', body });
  });

  it('passes the upstream status through', async () => {
    const fetchImpl = mock(async () => new Response('', { status: 429 }));
    const tunnel = createSentryTunnel(TUNNEL_DSN, fetchImpl as unknown as typeof fetch);

    expect(await tunnel(envelope(BROWSER_DSN))).toEqual({ status: 429 });
  });

  it.each([
    ['another project', 'https://f90718cce6eb40b3b8a19a4b04f60c5a@glitchtip.tomaskrbec.cz/1'],
    ['another key', 'https://deadbeef@glitchtip.tomaskrbec.cz/3'],
  ])('refuses envelopes for %s', async (_, dsn) => {
    const fetchImpl = okFetch();
    const tunnel = createSentryTunnel(TUNNEL_DSN, fetchImpl as unknown as typeof fetch);

    expect(await tunnel(envelope(dsn))).toEqual({ status: 403 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forwards to the configured host, whatever host the envelope names', async () => {
    const fetchImpl = okFetch();
    const tunnel = createSentryTunnel(TUNNEL_DSN, fetchImpl as unknown as typeof fetch);

    await tunnel(envelope('https://f90718cce6eb40b3b8a19a4b04f60c5a@attacker.example/3'));
    expect(fetchImpl.mock.calls[0][0]).toBe(ENVELOPE_URL);
  });

  it('refuses envelopes without a DSN header or with a broken header', async () => {
    const fetchImpl = okFetch();
    const tunnel = createSentryTunnel(TUNNEL_DSN, fetchImpl as unknown as typeof fetch);

    expect(await tunnel(envelope(undefined))).toEqual({ status: 400 });
    expect(await tunnel('not json\n{}')).toEqual({ status: 400 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers 502 when GlitchTip is unreachable', async () => {
    const fetchImpl = mock(async () => {
      throw new Error('ECONNREFUSED');
    });
    const tunnel = createSentryTunnel(TUNNEL_DSN, fetchImpl as unknown as typeof fetch);

    expect(await tunnel(envelope(BROWSER_DSN))).toEqual({ status: 502 });
  });

  it('throws on an invalid tunnel DSN', () => {
    expect(() => createSentryTunnel('nope')).toThrow();
  });
});

describe('sentryTunnelRoutes', () => {
  const post = (body: string) =>
    new Request('http://localhost/sentry-tunnel', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body,
    });

  it('serves no route without SENTRY_TUNNEL_DSN', async () => {
    const response = await sentryTunnelRoutes(undefined).handle(post(envelope(BROWSER_DSN)));
    expect(response.status).toBe(404);
  });

  it('serves no route, and does not throw, with an invalid DSN', async () => {
    const response = await sentryTunnelRoutes('nope').handle(post(envelope(BROWSER_DSN)));
    expect(response.status).toBe(404);
  });

  it('rejects envelopes for another project', async () => {
    const response = await sentryTunnelRoutes(TUNNEL_DSN).handle(
      post(envelope('https://deadbeef@glitchtip.tomaskrbec.cz/3'))
    );
    expect(response.status).toBe(403);
  });

  it('rejects oversized envelopes', async () => {
    const response = await sentryTunnelRoutes(TUNNEL_DSN).handle(
      post(`${envelope(BROWSER_DSN)}\n${'x'.repeat(1024 * 1024)}`)
    );
    expect(response.status).toBe(413);
  });
});
