import type { FastifyRequest } from 'fastify';

/**
 * Query-string parameters whose VALUES are credentials. Provider callbacks (e.g. the M-Pesa callback token) authenticate through the URL,
 * and Fastify logs the full URL of every request, so these values must be masked before anything is written to the log.
 */
const SENSITIVE_PARAM = /token|secret|key|signature|password|passwd|auth|code|credential|session/i;

const decode = (s: string): string => {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
};

/** Masks the value of every sensitive query parameter (names are matched after URL-decoding, so `t%6Fken` is caught too). */
export function redactUrl(url: string): string {
  const q = url.indexOf('?');
  if (q === -1) return url;
  const query = url
    .slice(q + 1)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) return pair;
      return SENSITIVE_PARAM.test(decode(pair.slice(0, eq))) ? `${pair.slice(0, eq)}=REDACTED` : pair;
    })
    .join('&');
  return `${url.slice(0, q)}?${query}`;
}

/** Same fields as Fastify's default request serializer, with the URL redacted. */
export const requestSerializer = (req: FastifyRequest) => {
  const version = req.headers?.['accept-version'];
  return {
    method: req.method,
    url: redactUrl(req.url),
    version: Array.isArray(version) ? version.join(',') : version,
    host: req.host,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort,
  };
};
