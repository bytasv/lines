/**
 * What a synced MCP connection row may hold, split out from the routes so the
 * filter is reachable from a test. It keeps known fields only, and the bridge
 * signs the list before sending it, so a field missing here is not just lost: it
 * stops the whole list verifying.
 */

/**
 * The env var names one connection row declares: its `envKeys`, then the keys
 * of an `env` map. Only a bridge that predates names-only sync still sends
 * `env`, and only rows written before it (and before the migration that
 * scrubbed them) still hold one; its values never get past here, its names are
 * kept. A row without `env` gets its `envKeys` back exactly as sent, so the
 * signature the bridge put over them still verifies.
 */
export function mcpEnvKeys(c: Record<string, unknown>): string[] | undefined {
  const declared = Array.isArray(c.envKeys)
    ? c.envKeys.filter((k): k is string => typeof k === 'string')
    : undefined;
  const env = c.env && typeof c.env === 'object' && !Array.isArray(c.env) ? Object.keys(c.env) : [];
  if (!env.length) return declared;
  const names = [...(declared ?? [])];
  for (const name of env) if (!names.includes(name)) names.push(name);
  return names;
}

// A type alias, not an interface: Prisma's Json input type needs an implicit
// index signature, which only object type literals get.
export type StoredConnection = {
  id: string;
  name: string;
  transport: 'http' | 'sse' | 'stdio';
  enabled: boolean;
  url?: string;
  command?: string;
  args?: string[];
  envKeys?: string[];
  headerKeys?: string[];
  oauth?: { clientId: string; callbackPort: number };
  timeout?: number;
};

/** One row reduced to its known fields, or null when it is not a connection at all. */
export function storedMcpConnection(raw: unknown): StoredConnection | null {
  const c = raw as Record<string, unknown> | null;
  if (!c || typeof c.id !== 'string' || typeof c.name !== 'string' || !c.name) return null;
  if (c.transport !== 'http' && c.transport !== 'sse' && c.transport !== 'stdio') return null;
  const row: StoredConnection = {
    id: c.id,
    name: c.name,
    transport: c.transport,
    enabled: c.enabled !== false,
  };
  if (typeof c.url === 'string') row.url = c.url;
  if (typeof c.command === 'string') row.command = c.command;
  if (Array.isArray(c.args)) row.args = c.args.filter((a): a is string => typeof a === 'string');
  const envKeys = mcpEnvKeys(c);
  if (envKeys) row.envKeys = envKeys;
  if (Array.isArray(c.headerKeys)) {
    row.headerKeys = c.headerKeys.filter((k): k is string => typeof k === 'string');
  }
  // These two and nothing else under `oauth`: a client secret has no place here.
  const oauth = c.oauth as { clientId?: unknown; callbackPort?: unknown } | null | undefined;
  if (typeof oauth?.clientId === 'string' && typeof oauth.callbackPort === 'number') {
    row.oauth = { clientId: oauth.clientId, callbackPort: oauth.callbackPort };
  }
  if (typeof c.timeout === 'number') row.timeout = c.timeout;
  return row;
}
