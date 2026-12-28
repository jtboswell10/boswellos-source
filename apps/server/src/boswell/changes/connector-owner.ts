// BoswellOS connectors (AGPL-3.0). Who is "the connector owner": a signed-in
// person (never an API key) whose role is owner and whose email is in the env
// list BOSWELL_CONNECTOR_USERS (comma separated). An empty or unset list means
// nobody. Only this person may create or change a watch that hands work to Ammon.
import { UserRole } from '../../common/helpers/types/permission';

export function connectorUsers(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.BOSWELL_CONNECTOR_USERS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isConnectorOwner(
  who: { role?: string | null; email?: string | null; isBotKey?: boolean },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!who || who.isBotKey === true) return false;
  if (who.role !== UserRole.OWNER) return false;
  const email = typeof who.email === 'string' ? who.email.trim().toLowerCase() : '';
  return !!email && connectorUsers(env).has(email);
}
