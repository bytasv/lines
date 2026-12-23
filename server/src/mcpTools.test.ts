import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  humanizeToolName,
  mcpGroupKey,
  mcpProvider,
  mcpToolTitle,
  parseMcpToolName,
  toolSearchServer,
  toolSearchTitle,
} from '../../web/src/lib/mcpTools.ts';

/**
 * MCP tool name formatting (web/src/lib/mcpTools.ts), tested from the server's
 * runner because that is the only test runner this repo has.
 */

describe('parseMcpToolName', () => {
  test('splits server and tool', () => {
    assert.deepEqual(parseMcpToolName('mcp__linear__create_issue'), { server: 'linear', tool: 'create_issue' });
  });

  test('a single underscore stays in the server name', () => {
    assert.deepEqual(parseMcpToolName('mcp__my_tracker__list'), { server: 'my_tracker', tool: 'list' });
  });

  test('the server ends at the first double underscore; the tool keeps the rest', () => {
    assert.deepEqual(parseMcpToolName('mcp__github__repos__list'), { server: 'github', tool: 'repos__list' });
  });

  test('connector-prefixed servers parse whole', () => {
    assert.deepEqual(parseMcpToolName('mcp__claude_ai_Linear__get_issue'), {
      server: 'claude_ai_Linear',
      tool: 'get_issue',
    });
  });

  test('non-MCP names are null', () => {
    assert.equal(parseMcpToolName('Bash'), null);
    assert.equal(parseMcpToolName('mcp__linear'), null);
    assert.equal(parseMcpToolName('mcp__linear__'), null);
    assert.equal(parseMcpToolName('mcp____tool'), null);
  });
});

describe('humanizeToolName', () => {
  test('snake, kebab and camel case read as a sentence', () => {
    assert.equal(humanizeToolName('get_runtime_logs'), 'Get runtime logs');
    assert.equal(humanizeToolName('get-runtime-logs'), 'Get runtime logs');
    assert.equal(humanizeToolName('getRuntimeLogs'), 'Get runtime logs');
  });

  test('acronyms keep their case', () => {
    assert.equal(humanizeToolName('list_PRs'), 'List PRs');
    assert.equal(humanizeToolName('getHTTPStatus'), 'Get HTTP status');
  });
});

describe('mcpProvider', () => {
  test('known vendors get their label and logo', () => {
    const p = mcpProvider('vercel');
    assert.equal(p.label, 'Vercel');
    assert.equal(p.icon, 'vercel');
    assert.equal(mcpProvider('linear').icon, 'linear');
    assert.equal(mcpProvider('awsknowledge').icon, 'aws');
  });

  test('a vendor with no logo keeps its label', () => {
    const p = mcpProvider('launchdarkly');
    assert.equal(p.label, 'LaunchDarkly');
    assert.equal(p.icon, undefined);
  });

  test('a connector prefix is stripped before lookup', () => {
    assert.equal(mcpProvider('claude_ai_Linear').label, 'Linear');
    assert.equal(mcpProvider('claude_ai_Linear').icon, 'linear');
  });

  test('unknown servers fall back to a title-cased label and no logo', () => {
    const p = mcpProvider('acme_tracker');
    assert.deepEqual(p, { server: 'acme_tracker', label: 'Acme tracker' });
  });

  test('title and group key', () => {
    assert.equal(mcpToolTitle('mcp__linear__create_issue'), 'Linear · Create issue');
    assert.equal(mcpToolTitle('Read'), null);
    assert.deepEqual(mcpGroupKey('mcp__figma__get_screenshot'), {
      key: 'mcp:figma',
      server: 'figma',
      label: 'Figma',
    });
    assert.deepEqual(mcpGroupKey('Read'), { key: 'Read', label: 'Read' });
  });
});

describe('toolSearchTitle', () => {
  test('a select loads named tools, MCP ones by provider and tool', () => {
    assert.equal(toolSearchTitle({ query: 'select:mcp__lines__render_design' }), 'Load Lines · Render design');
    assert.equal(
      toolSearchTitle({ query: 'select:mcp__linear__create_issue,mcp__linear__get_issue,Read' }),
      'Load Linear · Create issue and 2 more',
    );
    assert.equal(toolSearchTitle({ query: 'select:TaskCreate' }), 'Load TaskCreate');
  });

  test('anything else is a keyword search; no query is null', () => {
    assert.equal(toolSearchTitle({ query: 'notebook jupyter' }), 'Search tools for "notebook jupyter"');
    assert.equal(toolSearchTitle({}), null);
  });

  test('the logo server is set only when every loaded tool is from one MCP server', () => {
    assert.equal(toolSearchServer({ query: 'select:mcp__linear__a,mcp__linear__b' }), 'linear');
    assert.equal(toolSearchServer({ query: 'select:mcp__linear__a,mcp__figma__b' }), undefined);
    assert.equal(toolSearchServer({ query: 'select:mcp__linear__a,Read' }), undefined);
    assert.equal(toolSearchServer({ query: 'linear' }), undefined);
  });
});
