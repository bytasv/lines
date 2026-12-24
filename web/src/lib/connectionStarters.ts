/**
 * Things to do with each MCP connection, offered on the new-session screen. A
 * "starter" is an action's label plus the prompt it puts in the composer; it
 * never sends anything.
 *
 * Pure, and free of React and icon imports, so the server's test runner can load it.
 */
import type { McpConnection, MentionValue } from '@lines/shared';
import { codexUnsupportedReason } from './mcpConnections.ts';
import { mcpProvider } from './mcpTools.ts';

export interface Starter {
  label: string;
  /** Ends in a space when the user is meant to finish the sentence. */
  text: string;
}

export interface ConnectionStarters {
  /** The connection's id. */
  id: string;
  label: string;
  /** The server name to look the logo up by (`McpLogo`'s `server`). */
  logo: string;
  starters: Starter[];
}

interface Service {
  /** The vendor's documented MCP host, as in server/src/mcpDirectory.ts. */
  host: string;
  /** `name` is the connection's own label, so two Linear connections stay apart. */
  starters: (name: string) => Starter[];
}

/** Keyed by the connection name people give the service, lowercase. */
export const STARTER_SERVICES: Record<string, Service> = {
  linear: {
    host: 'mcp.linear.app',
    starters: (name) => [
      { label: 'Create an issue', text: `Create an issue in ${name}: ` },
      {
        label: 'What’s on my plate?',
        text: `List my open ${name} issues, most urgent first, and suggest what to pick up next.`,
      },
    ],
  },
  slack: {
    host: 'mcp.slack.com',
    starters: (name) => [
      { label: 'Summarize a channel', text: `Summarize the last 24 hours of this ${name} channel: ` },
      {
        label: 'What needs my reply?',
        text: `List the ${name} messages that mention me since yesterday and still need an answer.`,
      },
    ],
  },
  figma: {
    host: 'mcp.figma.com',
    starters: (name) => [
      { label: 'Build a design in code', text: `Build this ${name} design in code: ` },
      { label: 'Summarize comments', text: `Summarize the open comments in this ${name} file: ` },
    ],
  },
  vercel: {
    host: 'mcp.vercel.com',
    starters: (name) => [
      {
        label: 'Check the last deploy',
        text: `How did the latest ${name} deployment of this project go? Explain anything that failed.`,
      },
      {
        label: 'Find production errors',
        text: `List this project's ${name} runtime errors from the last 24 hours, most frequent first.`,
      },
    ],
  },
  cloudflare: {
    host: 'mcp.cloudflare.com',
    starters: (name) => [
      { label: 'See what’s deployed', text: `Give me an overview of what is deployed in my ${name} account.` },
      { label: 'Check DNS records', text: `List the ${name} DNS records for this domain: ` },
    ],
  },
  clerk: {
    host: 'mcp.clerk.com',
    starters: (name) => [
      { label: 'List new sign-ups', text: `List the users who signed up in ${name} in the last 7 days.` },
      {
        label: 'Explain sign-in errors',
        text: `Look at recent ${name} sign-in problems and explain what went wrong.`,
      },
    ],
  },
  github: {
    host: 'api.githubcopilot.com',
    starters: (name) => [
      {
        label: 'Review pull requests',
        text: `List the ${name} pull requests waiting for my review, oldest first.`,
      },
      { label: 'Create an issue', text: `Create an issue in ${name}: ` },
    ],
  },
  sentry: {
    host: 'mcp.sentry.dev',
    starters: (name) => [
      {
        label: 'Triage new issues',
        text: `List new unresolved ${name} issues from the last 24 hours and suggest which to fix first.`,
      },
      {
        label: 'Explain an error',
        text: `Explain this ${name} issue and find where it comes from in this project: `,
      },
    ],
  },
  notion: {
    host: 'mcp.notion.com',
    starters: (name) => [
      { label: 'Find a page', text: `Find the ${name} page about: ` },
      { label: 'Write a page', text: `Write a ${name} page about: ` },
    ],
  },
  atlassian: {
    host: 'mcp.atlassian.com',
    // Atlassian's server covers several products, so these name the product.
    starters: () => [
      { label: 'Create a Jira issue', text: 'Create a Jira issue: ' },
      {
        label: 'What’s on my plate?',
        text: 'List my open Jira issues, most urgent first, and suggest what to pick up next.',
      },
    ],
  },
  supabase: {
    host: 'mcp.supabase.com',
    starters: (name) => [
      { label: 'Explore my tables', text: `Describe the tables in my ${name} project and how they relate.` },
      { label: 'Check for problems', text: `Check my ${name} project for security and performance problems.` },
    ],
  },
};

const genericStarters = (name: string): Starter[] => [
  {
    label: 'See what it can do',
    text: `What can you do with my ${name} connection? Suggest three things to try.`,
  },
];

/** The catalog key for a connection: by name, else by exact host, because names are free text. */
function serviceKey(connection: McpConnection): string | undefined {
  const name = connection.name.toLowerCase();
  // Not a plain lookup: `constructor` is a valid connection name.
  if (Object.hasOwn(STARTER_SERVICES, name)) return name;
  if (!connection.url) return undefined;
  let host: string;
  try {
    host = new URL(connection.url).hostname;
  } catch {
    return undefined;
  }
  return Object.keys(STARTER_SERVICES).find((key) => STARTER_SERVICES[key].host === host);
}

/**
 * Whether a session on an OpenAI model can use this connection. Stricter than
 * `codexUnsupportedReason`: a remote server with no `Authorization` header needs
 * a sign-in, and Lines has no way to do one there.
 */
function usableOnOpenai(connection: McpConnection): boolean {
  if (codexUnsupportedReason(connection)) return false;
  return (
    connection.transport === 'stdio' ||
    (connection.headerKeys ?? []).some((name) => name.toLowerCase() === 'authorization')
  );
}

/** The usable connections with their starters: known services first, otherwise in list order. */
export function connectionStarters(connections: readonly McpConnection[], openai: boolean): ConnectionStarters[] {
  const known: ConnectionStarters[] = [];
  const other: ConnectionStarters[] = [];
  for (const connection of connections) {
    if (!connection.enabled || (openai && !usableOnOpenai(connection))) continue;
    const provider = mcpProvider(connection.name);
    const key = serviceKey(connection);
    (key ? known : other).push({
      id: connection.id,
      label: provider.label,
      logo: provider.icon ? connection.name : (key ?? connection.name),
      starters: key ? STARTER_SERVICES[key].starters(provider.label) : genericStarters(provider.label),
    });
  }
  return [...known, ...other];
}

/**
 * The draft with `text` in front. A starter already at the front (any of
 * `allStarters`) is replaced; whatever the user typed stays after it. A prompt
 * ending in a space continues on the same line, any other gets a blank line.
 */
export function withStarter(draft: MentionValue, text: string, allStarters: readonly string[]): MentionValue {
  // Longest first, in case one starter begins with another.
  const old = allStarters
    .filter((s) => draft.text.startsWith(s))
    .reduce((longest, s) => (s.length > longest.length ? s : longest), '');
  const typed = draft.text.slice(old.length).trimStart();
  const cut = draft.text.length - typed.length;
  const front = typed && !text.endsWith(' ') ? `${text}\n\n` : text;
  const delta = front.length - cut;
  return {
    text: front + typed,
    ranges: draft.ranges
      .filter((r) => r.start >= cut)
      .map((r) => ({ ...r, start: r.start + delta, end: r.end + delta })),
  };
}
