import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { McpConnection, MentionRange } from '@lines/shared';
import { connectionStarters, STARTER_SERVICES, withStarter } from '../../web/src/lib/connectionStarters.ts';
import { mcpProvider } from '../../web/src/lib/mcpTools.ts';
import { MCP_DIRECTORY } from './mcpDirectory.js';

/**
 * The new-session screen's connection starters (web/src/lib/connectionStarters.ts),
 * tested from the server's runner because that is the only test runner this repo has.
 */

const http = (name: string, url: string, patch: Partial<McpConnection> = {}): McpConnection => ({
  id: `id-${name}`,
  name,
  transport: 'http',
  url,
  enabled: true,
  ...patch,
});
const stdio = (name: string): McpConnection => ({
  id: `id-${name}`,
  name,
  transport: 'stdio',
  command: 'npx',
  enabled: true,
});

const LINEAR = http('linear', 'https://mcp.linear.app/mcp');
const names = (connections: McpConnection[], openai = false) =>
  connectionStarters(connections, openai).map((c) => c.id.slice(3));

describe('connectionStarters', () => {
  test('drops disabled connections and puts known services first, otherwise in list order', () => {
    const list = [
      stdio('my_tracker'),
      http('slack', 'https://mcp.slack.com/mcp'),
      http('figma', 'https://mcp.figma.com/mcp', { enabled: false }),
      stdio('other'),
      LINEAR,
    ];
    assert.deepEqual(names(list), ['slack', 'linear', 'my_tracker', 'other']);
  });

  test('an unknown connection gets the generic starter under its own label', () => {
    const [card] = connectionStarters([stdio('my_tracker')], false);
    assert.equal(card.label, 'My tracker');
    assert.deepEqual(card.starters, [
      {
        label: 'See what it can do',
        text: 'What can you do with my My tracker connection? Suggest three things to try.',
      },
    ]);
  });

  test('matches by name, whatever the host', () => {
    const [card] = connectionStarters([http('linear', 'https://proxy.example.com/mcp')], false);
    assert.equal(card.starters[0].text, 'Create an issue in Linear: ');
    assert.equal(card.logo, 'linear');
  });

  test('matches a custom name by host, keeping its own label', () => {
    const [card] = connectionStarters([http('linear-work', 'https://mcp.linear.app/mcp')], false);
    assert.equal(card.label, 'Linear work');
    assert.equal(card.logo, 'linear');
    assert.equal(card.starters[0].text, 'Create an issue in Linear work: ');
  });

  test('does not match a lookalike host, a bad URL or an Object.prototype name', () => {
    const cards = connectionStarters(
      [http('mine', 'https://my-mcp.vercel.app/mcp'), http('broken', 'not a url'), stdio('constructor')],
      false,
    );
    assert.equal(cards.length, 3);
    for (const card of cards) assert.equal(card.starters[0].label, 'See what it can do');
  });

  test('on an OpenAI model only stdio and Authorization connections stay', () => {
    const list = [
      LINEAR,
      http('sse', 'https://a.example.com/sse', { transport: 'sse', headerKeys: ['Authorization'] }),
      http('custom', 'https://b.example.com/mcp', { headerKeys: ['Authorization', 'X-Team'] }),
      http('bearer', 'https://c.example.com/mcp', { headerKeys: ['authorization'] }),
      stdio('local'),
    ];
    assert.deepEqual(names(list, true), ['bearer', 'local']);
    assert.equal(names(list).length, 5);
  });

  test('every service has a logo and the host the directory documents', () => {
    for (const [key, service] of Object.entries(STARTER_SERVICES)) {
      assert.ok(mcpProvider(key).icon, `${key} has no logo`);
      if (key === 'clerk') continue; // not in the directory
      const entry = MCP_DIRECTORY.find((e) => e.name === key);
      assert.ok(entry?.endpointHosts.includes(service.host), `${key}: ${service.host}`);
    }
  });
});

describe('withStarter', () => {
  const OPEN = 'Create an issue in Linear: ';
  const CLOSED = 'List my open Linear issues.';
  const ALL = [OPEN, CLOSED];
  const draft = (text: string, ranges: MentionRange[] = []) => ({ text, ranges });
  const mention = (text: string, label: string): MentionRange => {
    const start = text.indexOf(label);
    return { kind: 'file', id: label, label, expansion: '', start, end: start + label.length };
  };

  test('fills an empty draft', () => {
    assert.deepEqual(withStarter(draft(''), OPEN, ALL), draft(OPEN));
    assert.deepEqual(withStarter(draft(''), CLOSED, ALL), draft(CLOSED));
  });

  test('swaps an untouched starter', () => {
    assert.equal(withStarter(draft(OPEN), CLOSED, ALL).text, CLOSED);
    assert.equal(withStarter(draft(CLOSED), OPEN, ALL).text, OPEN);
  });

  test('swaps the starter and keeps the text typed after it', () => {
    const closed = withStarter(draft(`${OPEN}login is broken`), CLOSED, ALL);
    assert.equal(closed.text, `${CLOSED}\n\nlogin is broken`);
    assert.equal(withStarter(closed, OPEN, ALL).text, `${OPEN}login is broken`);
  });

  test('keeps plain typed text after the prompt', () => {
    assert.equal(withStarter(draft('login is broken'), OPEN, ALL).text, `${OPEN}login is broken`);
    assert.equal(withStarter(draft('login is broken'), CLOSED, ALL).text, `${CLOSED}\n\nlogin is broken`);
  });

  test('shifts mention ranges with their text', () => {
    const text = `${OPEN}see @app.ts please`;
    for (const next of [CLOSED, OPEN]) {
      const out = withStarter(draft(text, [mention(text, '@app.ts')]), next, ALL);
      assert.equal(out.ranges.length, 1);
      assert.equal(out.text.slice(out.ranges[0].start, out.ranges[0].end), '@app.ts');
    }
  });
});
