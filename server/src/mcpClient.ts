// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * The user's MCP connections for an engine that neither reports on them nor signs in to them:
 * Antigravity connects with the headers it is given, and that is all. So Lines asks each
 * server itself, and holds the tokens of those that want a sign-in.
 *
 * Claude Code and codex keep tokens of their own; these are not shared with them. They live
 * beside the other connection secrets, in a file only this user can read, and leave this
 * module in two ways: as the `Authorization` header of a push, and to the server they are
 * for. Never in a log, a transcript or a message to a browser, errors included.
 */
import { randomBytes } from 'node:crypto';
import { auth, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpConnection, McpServerStatusInfo } from '@lines/shared';
import type { McpConnections } from './mcpConnections.ts';

/** One connection's sign-in. Good for the address it was made with, and no other. */
export interface McpSignIn {
  url: string;
  /** How Lines is registered with the server, and the address it may send the user back to. */
  client?: OAuthClientInformationMixed;
  redirectUrl?: string;
  tokens?: OAuthTokens;
  /** ms epoch the access token stops working. */
  expiresAt?: number;
}

export interface McpTokenStore {
  loadMcpTokens(): Record<string, McpSignIn>;
  saveMcpTokens(tokens: Record<string, McpSignIn>): void;
}

const CHECK_MS = 20_000;
/** A token this close to its end is renewed before it is used. */
const RENEW_MS = 2 * 60_000;

export const SSE_NOT_HERE = 'This server speaks SSE, which only Claude sessions can use.';
export const OWN_CLIENT_NOT_HERE = 'This connection signs in with a client ID of your own, which only Claude sessions can use.';

/** An error in words, with nothing in it that came from a request or an answer's body. */
function inWords(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  const message = err instanceof Error ? err.message.split('\n', 1)[0]!.slice(0, 200) : '';
  if (/bearer|token|secret|code=/i.test(message) || !message) return `The server could not be reached${code ? ` (${String(code)})` : ''}.`;
  return message;
}

export class McpSignIns {
  private all: Record<string, McpSignIn>;
  /** Handshakes waiting for the browser, by connection id. */
  private pending = new Map<string, { verifier: string; redirectUrl: string }>();
  private renewing = new Map<string, Promise<void>>();

  constructor(
    private connections: Pick<McpConnections, 'list' | 'serverConfigs'>,
    private store: McpTokenStore,
  ) {
    this.all = store.loadMcpTokens();
  }

  private save() {
    const known = new Set(this.connections.list().map((c) => c.id));
    for (const id of Object.keys(this.all)) if (!known.has(id)) delete this.all[id];
    try {
      this.store.saveMcpTokens(this.all);
    } catch {
      // Without its cause: nothing about this file belongs in a log line.
      console.warn('[mcp] could not persist connection sign-ins');
    }
  }

  private of(connection: McpConnection): McpSignIn {
    const url = connection.url ?? '';
    const known = this.all[connection.id];
    return known?.url === url ? known : { url };
  }

  private set(connection: McpConnection, change: Partial<McpSignIn>) {
    this.all[connection.id] = { ...this.of(connection), ...change };
    this.save();
  }

  /**
   * What the protocol's own sign-in code asks of us: for a new sign-in, coming back to
   * `back`, or without it to renew the tokens there are. `opened` gets the address the user
   * has to visit.
   */
  private provider(connection: McpConnection, back: string | undefined, opened: (url: URL) => void = () => {}): OAuthClientProvider {
    // Without one the protocol takes it for a sign-in with no user at all.
    const redirectUrl = back ?? this.of(connection).redirectUrl ?? 'http://127.0.0.1/';
    const state = randomBytes(32).toString('base64url');
    return {
      redirectUrl,
      clientMetadata: {
        client_name: 'Lines',
        redirect_uris: [redirectUrl],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      state: () => state,
      clientInformation: () => {
        const known = this.of(connection);
        // Registered for another address (the port changes with every start): only good for renewing.
        return !back || known.redirectUrl === back ? known.client : undefined;
      },
      saveClientInformation: (client) => this.set(connection, { client, redirectUrl }),
      // For a new sign-in there are none, or it would only be renewed.
      tokens: () => (back ? undefined : this.of(connection).tokens),
      saveTokens: (tokens) =>
        this.set(connection, {
          // A renewal may leave the lasting one out: it stays as it was.
          tokens: { ...tokens, refresh_token: tokens.refresh_token ?? this.of(connection).tokens?.refresh_token },
          expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
        }),
      redirectToAuthorization: opened,
      saveCodeVerifier: (verifier) => {
        if (back) this.pending.set(connection.id, { verifier, redirectUrl: back });
      },
      codeVerifier: () => {
        const waiting = this.pending.get(connection.id);
        if (!waiting) throw new Error('This sign-in is no longer waited for.');
        return waiting.verifier;
      },
      invalidateCredentials: (scope) => {
        if (scope === 'all' || scope === 'client') this.set(connection, { client: undefined, redirectUrl: undefined });
        if (scope === 'all' || scope === 'tokens') this.set(connection, { tokens: undefined, expiresAt: undefined });
      },
    };
  }

  private find(name: string): McpConnection | undefined {
    return this.connections.list().find((c) => c.name === name);
  }

  /** Start a sign-in: the address the user has to visit, and the state it comes back with. */
  async start(name: string, redirectUrl: string): Promise<{ authUrl: string; state: string } | { error: string }> {
    const connection = this.find(name);
    if (!connection?.url) return { error: `${name} needs no sign-in.` };
    if (connection.transport === 'sse') return { error: SSE_NOT_HERE };
    if (connection.oauth) return { error: OWN_CLIENT_NOT_HERE };
    let visit: URL | undefined;
    try {
      await auth(this.provider(connection, redirectUrl, (url) => (visit = url)), { serverUrl: connection.url });
    } catch (err) {
      return { error: `Could not start authorization: ${inWords(err)}` };
    }
    const state = visit?.searchParams.get('state');
    if (!visit || !state || !/^https?:$/.test(visit.protocol)) return { error: `${name} gave no address to sign in at.` };
    return { authUrl: visit.toString(), state };
  }

  /** The browser came back. The caller has matched its `state`. */
  async complete(name: string, callbackUrl: string): Promise<{ ok: true } | { error: string }> {
    const connection = this.find(name);
    const waiting = connection && this.pending.get(connection.id);
    const code = new URL(callbackUrl).searchParams.get('code');
    if (!connection?.url || !waiting || !code) return { error: 'This sign-in is no longer waited for. Authorize again.' };
    try {
      await auth(this.provider(connection, waiting.redirectUrl), { serverUrl: connection.url, authorizationCode: code });
      return { ok: true };
    } catch (err) {
      return { error: `Authorization did not complete: ${inWords(err)}` };
    } finally {
      this.pending.delete(connection.id);
    }
  }

  /** Whether a token has to be renewed before the next push. */
  get due(): boolean {
    return this.expiring().length > 0;
  }

  private expiring(): McpConnection[] {
    return this.connections.list().filter((c) => {
      const { tokens, expiresAt } = this.of(c);
      return c.enabled && !!tokens?.refresh_token && expiresAt !== undefined && expiresAt - Date.now() < RENEW_MS;
    });
  }

  /** Renew what is about to end. One that cannot be renewed is dropped: it needs a new sign-in. */
  async renew(): Promise<void> {
    await Promise.all(
      this.expiring().map((connection) => {
        const running = this.renewing.get(connection.id);
        if (running) return running;
        const renewal = auth(this.provider(connection, undefined), { serverUrl: connection.url! })
          .then((result) => {
            if (result !== 'AUTHORIZED') this.set(connection, { tokens: undefined, expiresAt: undefined });
          })
          // The network, say: the old one is used while it lasts.
          .catch((err: unknown) => console.warn(`[mcp] ${connection.name}: the sign-in could not be renewed: ${inWords(err)}`))
          .finally(() => this.renewing.delete(connection.id));
        this.renewing.set(connection.id, renewal);
        return renewal;
      }),
    );
  }

  /** Every connection Antigravity can use, as `serverConfigs` gives them, with its token on it. */
  configs(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    const byName = new Map(this.connections.list().map((c) => [c.name, c]));
    for (const [name, raw] of Object.entries(this.connections.serverConfigs())) {
      const config = raw as { type?: string; headers?: Record<string, string> };
      const connection = byName.get(name);
      if (!connection || config.type === 'sse') continue;
      const token = this.of(connection).tokens?.access_token;
      const own = Object.keys(config.headers ?? {}).some((h) => h.toLowerCase() === 'authorization');
      out[name] = token && config.type === 'http' && !own ? { ...config, headers: { ...config.headers, Authorization: `Bearer ${token}` } } : { ...config };
    }
    return out;
  }

  /** Ask every server how it is: reachable, in need of a sign-in, or what is wrong with it. */
  async check(): Promise<McpServerStatusInfo[]> {
    await this.renew();
    const configs = this.configs();
    return Promise.all(
      this.connections.list().map(async (connection): Promise<McpServerStatusInfo> => {
        const { name } = connection;
        if (!connection.enabled) return { name, status: 'disabled' };
        if (connection.transport === 'sse') return { name, status: 'failed', error: SSE_NOT_HERE };
        const config = configs[name];
        if (!config) return { name, status: 'failed', error: 'This connection is not complete.' };
        return checkServer(name, config);
      }),
    );
  }
}

async function checkServer(name: string, config: Record<string, unknown>): Promise<McpServerStatusInfo> {
  const client = new Client({ name: 'lines', version: '1.0.0' });
  const transport: Transport =
    typeof config.command === 'string'
      ? new StdioClientTransport({
          command: config.command,
          args: (config.args as string[] | undefined) ?? [],
          env: { ...(process.env as Record<string, string>), ...(config.env as Record<string, string> | undefined) },
          stderr: 'ignore',
        })
      : (new StreamableHTTPClientTransport(new URL(String(config.url)), {
          requestInit: { headers: config.headers as Record<string, string> | undefined },
        }) as Transport);
  try {
    await client.connect(transport, { timeout: CHECK_MS });
    const { tools } = await client.listTools(undefined, { timeout: CHECK_MS });
    return { name, status: 'connected', ...(tools.length ? { tools: tools.map((t) => t.name) } : {}) };
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (err instanceof UnauthorizedError || code === 401) return { name, status: 'needs-auth' };
    return { name, status: 'failed', error: inWords(err) };
  } finally {
    void client.close().catch(() => {});
  }
}
