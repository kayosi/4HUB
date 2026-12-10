/**
 * Audit rows are read by administrators in the dashboard. Whatever a module wrote into `data` must never surface secrets:
 * any key that looks like a credential, token, key, hash, signature or storage path is masked, at any depth.
 */
const SENSITIVE = /pass|secret|token|hash|signature|authorization|cookie|credential|api.?key|license.?key|entitlement.?key|storage|path|phone/i;
const MAX_DEPTH = 6;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE.test(k) ? '[hidden]' : redact(v, depth + 1)]));
  }
  if (typeof value === 'string' && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}
