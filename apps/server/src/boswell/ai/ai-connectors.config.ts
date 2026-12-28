// BoswellOS connectors (AGPL-3.0). Settings and the gate for the chat's
// connector tools. Everything is read from the environment at call time, so a
// change to the env file needs only a restart, and tests can set it freely.
import { UserRole } from '../../common/helpers/types/permission';

export const CONNECTOR_TIMEOUT_MS = 20_000;
/** A connector result handed to the model is cut to this many characters. */
export const CONNECTOR_RESULT_CHARS = 12_000;
export const MCP_PROTOCOL_VERSION = '2025-06-18';

export interface ConnectorSettings {
  url: string;
  key: string;
  users: string[];
}

/**
 * https is fine for any host. Plain http only where the key cannot leave the
 * machine or the private network: loopback, 10/8, 172.16/12, 192.168/16, or a
 * single-label Docker service name. Returns a problem in words, or null.
 */
export function bridgeUrlProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'BOSWELL_BRIDGE_URL is not a valid URL';
  }
  if (u.protocol === 'https:') return null;
  if (u.protocol !== 'http:') return 'BOSWELL_BRIDGE_URL must start with https:// (or http:// for a private address)';
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1') return null;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return null;
  } else if (/^[a-z0-9_-]+$/.test(host)) {
    return null; // a single-label name, such as a Docker service
  }
  return 'BOSWELL_BRIDGE_URL uses plain http:// to a public host, which would send the key unencrypted; use https://';
}

/** All three variables, or null. Never log or return `key`. */
export function readConnectorSettings(env: NodeJS.ProcessEnv = process.env): ConnectorSettings | null {
  const url = (env.BOSWELL_BRIDGE_URL ?? '').trim();
  const key = (env.BOSWELL_BRIDGE_KEY ?? '').trim();
  const users = (env.BOSWELL_CONNECTOR_USERS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!url || !key || users.length === 0) return null;
  if (bridgeUrlProblem(url)) return null;
  return { url, key, users };
}

/**
 * The gate. Connector tools exist only for a signed-in workspace owner whose
 * email is on the list, and only when the bridge is fully configured.
 */
export function connectorsAllowed(
  user: { email?: string | null; role?: string | null } | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const s = readConnectorSettings(env);
  if (!s || !user?.email) return false;
  if (user.role !== UserRole.OWNER) return false;
  return s.users.includes(user.email.trim().toLowerCase());
}
