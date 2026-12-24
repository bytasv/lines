import type { CSSProperties } from 'react';
import { Text, useComputedColorScheme } from '@mantine/core';
import {
  IconBrandAws,
  IconBrandOpenai,
  IconBrandSlack,
  IconBrandTwilio,
  IconPlug,
  IconSearch,
  type Icon,
} from '@tabler/icons-react';
import {
  siAirtable,
  siAsana,
  siAstro,
  siAtlassian,
  siBox,
  siBuildkite,
  siClerk,
  siCloudflare,
  siCloudinary,
  siDatadog,
  siEgnyte,
  siFigma,
  siGithub,
  siGitlab,
  siGooglebigquery,
  siGooglecloud,
  siGooglemaps,
  siHubspot,
  siHuggingface,
  siIndeed,
  siIntercom,
  siJira,
  siKubernetes,
  siLinear,
  siMercadopago,
  siMongodb,
  siNeon,
  siNetlify,
  siNotion,
  siOpenzeppelin,
  siPaypal,
  siPrisma,
  siSentry,
  siSnowflake,
  siSquare,
  siStackoverflow,
  siStripe,
  siSupabase,
  siTrello,
  siVercel,
  siWebflow,
  siWix,
  siWolfram,
  siZapier,
  type SimpleIcon,
} from 'simple-icons';
import logoUrl from '../assets/logo-mark.png';
import {
  humanizeToolName,
  mcpProvider,
  parseMcpToolName,
  toolDisplayName,
  toolSearchTarget,
  type McpIconKey,
} from '../lib/mcpTools';

/** Brands simple-icons no longer carries: a Tabler glyph in the brand colour. */
type TablerKey = 'aws' | 'openai' | 'slack' | 'twilio';

const TABLER: Record<TablerKey, { glyph: Icon; hex: string }> = {
  aws: { glyph: IconBrandAws, hex: 'FF9900' },
  openai: { glyph: IconBrandOpenai, hex: '10A37F' },
  slack: { glyph: IconBrandSlack, hex: '4A154B' },
  twilio: { glyph: IconBrandTwilio, hex: 'F22F46' },
};

// Named imports only, so the bundle keeps these and tree-shakes the other
// few thousand icons out of simple-icons' index.
const SIMPLE: Record<Exclude<McpIconKey, TablerKey | 'lines'>, SimpleIcon> = {
  airtable: siAirtable,
  asana: siAsana,
  astro: siAstro,
  atlassian: siAtlassian,
  box: siBox,
  buildkite: siBuildkite,
  clerk: siClerk,
  cloudflare: siCloudflare,
  cloudinary: siCloudinary,
  datadog: siDatadog,
  egnyte: siEgnyte,
  figma: siFigma,
  github: siGithub,
  gitlab: siGitlab,
  googlebigquery: siGooglebigquery,
  googlecloud: siGooglecloud,
  googlemaps: siGooglemaps,
  hubspot: siHubspot,
  huggingface: siHuggingface,
  indeed: siIndeed,
  intercom: siIntercom,
  jira: siJira,
  kubernetes: siKubernetes,
  linear: siLinear,
  mercadopago: siMercadopago,
  mongodb: siMongodb,
  neon: siNeon,
  netlify: siNetlify,
  notion: siNotion,
  openzeppelin: siOpenzeppelin,
  paypal: siPaypal,
  prisma: siPrisma,
  sentry: siSentry,
  snowflake: siSnowflake,
  square: siSquare,
  stackoverflow: siStackoverflow,
  stripe: siStripe,
  supabase: siSupabase,
  trello: siTrello,
  vercel: siVercel,
  webflow: siWebflow,
  wix: siWix,
  wolfram: siWolfram,
  zapier: siZapier,
};

/** WCAG relative luminance of a `RRGGBB` hex, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const ch = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/**
 * The brand colour, unless it would vanish into the theme's surface (Vercel's
 * and Notion's black, GitHub's near-black in dark mode; a near-white brand in
 * light mode): then the text colour, as the brand's own mono logo would read.
 */
function brandFill(hex: string, scheme: 'light' | 'dark'): string {
  const l = luminance(hex);
  if (scheme === 'dark' ? l < 0.06 : l > 0.75) return 'currentColor';
  return `#${hex}`;
}

/**
 * One MCP provider's logo: its brand glyph in its brand colour (simple-icons,
 * bundled), the Lines mark for Lines' own server, or a dimmed plug for a
 * provider with no known logo.
 */
export function McpLogo({
  server,
  size = 16,
  ring,
  style,
}: {
  server: string;
  size?: number;
  /** A rounded-square backdrop in this colour, for logos stacked over each other. */
  ring?: string;
  style?: CSSProperties;
}) {
  const scheme = useComputedColorScheme('dark');
  const p = mcpProvider(server);
  // Rounded square, never a circle: few logos are round, and a circle crops the rest.
  const radius = Math.max(3, Math.round(size * 0.25));
  const base: CSSProperties = {
    width: size,
    height: size,
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    ...(ring ? { background: ring, borderRadius: radius, boxShadow: `0 0 0 1.5px ${ring}` } : {}),
    ...style,
  };
  // A ring backdrop leaves the glyph a little room inside the circle.
  const glyph = ring ? Math.round(size * 0.78) : size;
  // The mark is dark on transparent: it keeps its white tile, or it vanishes in dark mode.
  if (p.icon === 'lines') {
    return (
      <span
        aria-hidden
        style={{ ...base, background: '#fff', borderRadius: radius }}
      >
        <img src={logoUrl} alt="" style={{ width: '72%', height: '72%', objectFit: 'contain' }} />
      </span>
    );
  }
  if (p.icon && p.icon in TABLER) {
    const { glyph: Glyph, hex } = TABLER[p.icon as TablerKey];
    return (
      <span aria-hidden style={{ ...base, color: brandFill(hex, scheme) }}>
        <Glyph size={glyph} stroke={1.8} />
      </span>
    );
  }
  const icon = p.icon ? SIMPLE[p.icon as keyof typeof SIMPLE] : undefined;
  if (!icon) {
    return (
      <span aria-hidden style={{ ...base, color: 'var(--mantine-color-dimmed)' }}>
        <IconPlug size={glyph} stroke={1.6} />
      </span>
    );
  }
  return (
    <span aria-hidden style={base}>
      <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill={brandFill(icon.hex, scheme)} style={{ display: 'block' }}>
        <path d={icon.path} />
      </svg>
    </span>
  );
}

/**
 * An MCP tool name as people read it: logo, dimmed provider, then the tool in
 * bold (`[logo] Linear · Create issue`). The raw `mcp__…` name is the tooltip.
 * Renders the raw name as-is for a tool that isn't MCP.
 */
export function McpToolLabel({
  tool,
  size = 16,
  color,
}: {
  /** The tool's full name, `mcp__<server>__<tool>`. */
  tool: string;
  size?: number;
  /** Text colour for the whole label (a failed call reads red). */
  color?: string;
}) {
  const parsed = parseMcpToolName(tool);
  if (!parsed) return <span title={tool}>{tool}</span>;
  return (
    <span
      title={tool}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flexShrink: 0, maxWidth: '60%' }}
    >
      <McpLogo server={parsed.server} size={size} />
      <Text span size="xs" c={color ?? 'dimmed'} style={{ flexShrink: 0 }}>
        {mcpProvider(parsed.server).label} ·
      </Text>
      <Text span size="xs" fw={600} c={color} truncate>
        {humanizeToolName(parsed.tool)}
      </Text>
    </span>
  );
}

/**
 * A `ToolSearch` call as people read it, styled like McpToolLabel: the loaded
 * tools' provider logos, dimmed `Load`, then the tools in bold
 * (`[logo] Load · Lines · Propose ui`); a keyword search reads `Search tools ·
 * "deploy"`. Null when the input has no query, so the caller keeps its badge.
 */
export function ToolSearchLabel({
  input,
  color,
}: {
  input: Record<string, unknown> | undefined;
  /** Text colour for the whole label (a failed call reads red). */
  color?: string;
}) {
  const target = toolSearchTarget(input);
  if (!target) return null;
  const servers =
    target.kind === 'select'
      ? [...new Set(target.names.map((n) => parseMcpToolName(n)?.server).filter((s): s is string => !!s))]
      : [];
  const raw = typeof input?.query === 'string' ? input.query : '';
  return (
    <span
      title={raw}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flexShrink: 1 }}
    >
      {servers.length > 0 ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
          {servers.slice(0, 3).map((s, i) => (
            <McpLogo key={s} server={s} size={16} style={{ marginLeft: i === 0 ? 0 : -3 }} />
          ))}
        </span>
      ) : (
        <IconSearch size={14} stroke={1.8} style={{ flexShrink: 0, color: 'var(--mantine-color-dimmed)' }} />
      )}
      <Text span size="xs" c={color ?? 'dimmed'} style={{ flexShrink: 0 }}>
        {target.kind === 'select' ? 'Load ·' : 'Search tools ·'}
      </Text>
      <Text span size="xs" fw={600} c={color} truncate>
        {target.kind === 'select' ? target.names.map(toolDisplayName).join(', ') : `"${target.query}"`}
      </Text>
    </span>
  );
}
