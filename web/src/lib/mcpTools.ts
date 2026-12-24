/**
 * Readable names for MCP tool calls. Both engines name an MCP tool
 * `mcp__<server>__<tool>` (shared/codex.ts maps Codex calls onto the same
 * scheme), which is accurate and unreadable; this turns it into a provider
 * ("Linear") and a tool ("Create issue") the transcript and the context popover
 * can show, keeping the raw name for a tooltip.
 *
 * Pure, and free of React and icon imports, so the server's test runner can load
 * it: the logo is named by `icon`, and McpToolLabel maps the name to its glyph.
 */

export interface McpToolName {
  server: string;
  tool: string;
}

/**
 * Splits `mcp__<server>__<tool>`. The server ends at the first `__` after the
 * prefix, so a tool name may itself hold `__`; a server name holding `__` (the
 * connection validator allows it, the CLI's own configs too) mis-splits, which
 * only costs readability. Null for anything that isn't an MCP tool.
 */
export function parseMcpToolName(name: string): McpToolName | null {
  if (!name.startsWith('mcp__')) return null;
  const rest = name.slice(5);
  const at = rest.indexOf('__');
  if (at <= 0 || at + 2 >= rest.length) return null;
  return { server: rest.slice(0, at), tool: rest.slice(at + 2) };
}

/** `get_runtime_logs`, `get-runtime-logs`, `getRuntimeLogs` all read `Get runtime logs`. */
export function humanizeToolName(tool: string): string {
  const words = tool
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    // `HTTPStatus` splits before `Status`; a plural acronym (`PRs`) stays whole.
    .replace(/([A-Z]+)([A-Z](?!s\b)[a-z])/g, '$1 $2')
    .split(/[\s_\-.]+/)
    .filter(Boolean);
  if (words.length === 0) return tool;
  const lower = words.map((w) => (/^[A-Z0-9]{2,}s?$/.test(w) ? w : w.toLowerCase()));
  const sentence = lower.join(' ');
  return sentence[0].toUpperCase() + sentence.slice(1);
}

/**
 * Logo names McpToolLabel knows: simple-icons slugs, plus the few brands
 * simple-icons no longer carries (`aws`, `openai`, `slack`, `twilio`), which
 * keep a Tabler glyph, and `lines` for Lines' own mark. Anything else renders a
 * neutral plug.
 */
export type McpIconKey =
  | 'airtable'
  | 'asana'
  | 'astro'
  | 'atlassian'
  | 'aws'
  | 'box'
  | 'buildkite'
  | 'clerk'
  | 'cloudflare'
  | 'cloudinary'
  | 'datadog'
  | 'egnyte'
  | 'figma'
  | 'github'
  | 'gitlab'
  | 'googlebigquery'
  | 'googlecloud'
  | 'googlemaps'
  | 'hubspot'
  | 'huggingface'
  | 'indeed'
  | 'intercom'
  | 'jira'
  | 'kubernetes'
  | 'linear'
  | 'lines'
  | 'mercadopago'
  | 'mongodb'
  | 'neon'
  | 'netlify'
  | 'notion'
  | 'openai'
  | 'openzeppelin'
  | 'paypal'
  | 'prisma'
  | 'sentry'
  | 'slack'
  | 'snowflake'
  | 'square'
  | 'stackoverflow'
  | 'stripe'
  | 'supabase'
  | 'trello'
  | 'twilio'
  | 'vercel'
  | 'webflow'
  | 'wix'
  | 'wolfram'
  | 'zapier';

export interface McpProvider {
  /** Server name as the CLI reports it: the grouping key. */
  server: string;
  label: string;
  /** Absent for a provider with no known logo. */
  icon?: McpIconKey;
}

/**
 * Known providers, keyed by lowercased server name. Labels mirror the `vendor`
 * column of server/src/mcpDirectory.ts for the vendors listed there (kept as a
 * small web-side copy: web never imports server code). Logos are bundled
 * (simple-icons), never fetched: a favicon fetch would tell a third party which
 * services the user works with.
 */
const BRANDS: Record<string, { label: string; icon?: McpIconKey }> = {
  lines: { label: 'Lines', icon: 'lines' },
  linear: { label: 'Linear', icon: 'linear' },
  launchdarkly: { label: 'LaunchDarkly' },
  atlassian: { label: 'Atlassian', icon: 'atlassian' },
  jira: { label: 'Jira', icon: 'jira' },
  notion: { label: 'Notion', icon: 'notion' },
  asana: { label: 'Asana', icon: 'asana' },
  airtable: { label: 'Airtable', icon: 'airtable' },
  box: { label: 'Box', icon: 'box' },
  egnyte: { label: 'Egnyte', icon: 'egnyte' },
  trello: { label: 'Trello', icon: 'trello' },
  github: { label: 'GitHub', icon: 'github' },
  gitlab: { label: 'GitLab', icon: 'gitlab' },
  buildkite: { label: 'Buildkite', icon: 'buildkite' },
  stackoverflow: { label: 'Stack Overflow', icon: 'stackoverflow' },
  openzeppelin: { label: 'OpenZeppelin', icon: 'openzeppelin' },
  astro: { label: 'Astro', icon: 'astro' },
  sentry: { label: 'Sentry', icon: 'sentry' },
  datadog: { label: 'Datadog', icon: 'datadog' },
  vercel: { label: 'Vercel', icon: 'vercel' },
  netlify: { label: 'Netlify', icon: 'netlify' },
  cloudflare: { label: 'Cloudflare', icon: 'cloudflare' },
  supabase: { label: 'Supabase', icon: 'supabase' },
  clerk: { label: 'Clerk', icon: 'clerk' },
  neon: { label: 'Neon', icon: 'neon' },
  prisma: { label: 'Prisma', icon: 'prisma' },
  snowflake: { label: 'Snowflake', icon: 'snowflake' },
  mongodb: { label: 'MongoDB', icon: 'mongodb' },
  awsknowledge: { label: 'AWS Knowledge', icon: 'aws' },
  bigquery: { label: 'Google BigQuery', icon: 'googlebigquery' },
  gke: { label: 'Google Kubernetes Engine', icon: 'kubernetes' },
  gce: { label: 'Google Compute Engine', icon: 'googlecloud' },
  googlemaps: { label: 'Google Maps', icon: 'googlemaps' },
  figma: { label: 'Figma', icon: 'figma' },
  canva: { label: 'Canva' },
  webflow: { label: 'Webflow', icon: 'webflow' },
  wix: { label: 'Wix', icon: 'wix' },
  cloudinary: { label: 'Cloudinary', icon: 'cloudinary' },
  stripe: { label: 'Stripe', icon: 'stripe' },
  square: { label: 'Square', icon: 'square' },
  paypal: { label: 'PayPal', icon: 'paypal' },
  mercadopago: { label: 'Mercado Pago', icon: 'mercadopago' },
  slack: { label: 'Slack', icon: 'slack' },
  intercom: { label: 'Intercom', icon: 'intercom' },
  hubspot: { label: 'HubSpot', icon: 'hubspot' },
  twilio: { label: 'Twilio', icon: 'twilio' },
  indeed: { label: 'Indeed', icon: 'indeed' },
  wolfram: { label: 'Wolfram', icon: 'wolfram' },
  huggingface: { label: 'Hugging Face', icon: 'huggingface' },
  zapier: { label: 'Zapier', icon: 'zapier' },
  openai: { label: 'OpenAI', icon: 'openai' },
  playwright: { label: 'Playwright' },
  pencil: { label: 'Pencil' },
  context7: { label: 'Context7' },
};

/** Prefixes connectors carry in front of the vendor's own name (`claude_ai_Linear`). */
const CONNECTOR_PREFIXES = [/^claude_ai_/i, /^claude-ai-/i];

function brandKey(server: string): string {
  let key = server;
  for (const re of CONNECTOR_PREFIXES) key = key.replace(re, '');
  return key.toLowerCase();
}

/** `my_tracker` reads `My tracker`; a connector prefix is dropped first. */
function fallbackLabel(server: string): string {
  let key = server;
  for (const re of CONNECTOR_PREFIXES) key = key.replace(re, '');
  return humanizeToolName(key || server);
}

const providerCache = new Map<string, McpProvider>();

/** How one MCP server is shown: label and logo. */
export function mcpProvider(server: string): McpProvider {
  const cached = providerCache.get(server);
  if (cached) return cached;
  const brand = BRANDS[brandKey(server)];
  const provider: McpProvider = {
    server,
    label: brand?.label ?? fallbackLabel(server),
    ...(brand?.icon ? { icon: brand.icon } : {}),
  };
  providerCache.set(server, provider);
  return provider;
}

/** `Linear · Create issue` for an MCP tool name; null for anything else. */
export function mcpToolTitle(name: string): string | null {
  const parsed = parseMcpToolName(name);
  if (!parsed) return null;
  return `${mcpProvider(parsed.server).label} · ${humanizeToolName(parsed.tool)}`;
}

/**
 * What a `ToolSearch` call asked for: `select:<a>,<b>` loads named tools (most
 * often MCP tools whose schemas were deferred), anything else is a keyword
 * search. Null when the input has no query.
 */
export function toolSearchTarget(
  input: Record<string, unknown> | undefined,
): { kind: 'select'; names: string[] } | { kind: 'search'; query: string } | null {
  const query = typeof input?.query === 'string' ? input.query.trim() : '';
  if (!query) return null;
  if (query.startsWith('select:')) {
    const names = query
      .slice(7)
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);
    if (names.length > 0) return { kind: 'select', names };
  }
  return { kind: 'search', query };
}

/** One loaded tool as people read it: `Linear · Create issue`, or the built-in's own name. */
export function toolDisplayName(name: string): string {
  return mcpToolTitle(name) ?? name;
}

/**
 * A `ToolSearch` call as a sentence: `Load Lines · Propose ui`, `Load Linear ·
 * Create issue and 2 more`, `Search tools for "deploy"`. Null without a query.
 */
export function toolSearchTitle(input: Record<string, unknown> | undefined): string | null {
  const target = toolSearchTarget(input);
  if (!target) return null;
  if (target.kind === 'search') return `Search tools for "${target.query}"`;
  const [first, ...rest] = target.names;
  return `Load ${toolDisplayName(first)}${rest.length > 0 ? ` and ${rest.length} more` : ''}`;
}

/** The one MCP server every tool a `ToolSearch` loads belongs to, if there is one: its logo leads the row. */
export function toolSearchServer(input: Record<string, unknown> | undefined): string | undefined {
  const target = toolSearchTarget(input);
  if (target?.kind !== 'select') return undefined;
  const servers = new Set(target.names.map((n) => parseMcpToolName(n)?.server));
  if (servers.size !== 1) return undefined;
  return [...servers][0];
}

/** Built-in tools whose own name reads badly in a tally or on a card. */
const BUILTIN_LABELS: Record<string, string> = {
  ToolSearch: 'Tool search',
  ApplyPatch: 'Edit',
  ViewImage: 'View image',
};

/** A built-in tool's name as people read it. */
export function builtinToolLabel(name: string): string {
  return BUILTIN_LABELS[name] ?? name;
}

/** The grouping key for a tally: the server for an MCP tool, the tool's label otherwise. */
export function mcpGroupKey(name: string): { key: string; server?: string; label: string } {
  const parsed = parseMcpToolName(name);
  if (!parsed) {
    const label = builtinToolLabel(name);
    return { key: label, label };
  }
  return { key: `mcp:${parsed.server}`, server: parsed.server, label: mcpProvider(parsed.server).label };
}
