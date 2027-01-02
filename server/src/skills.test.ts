import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { skillsFor } from './skills.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-skills-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** A project, a home folder and Lines' codex home, with a way to put a skill in any of them. */
function setup() {
  const root = fs.mkdtempSync(path.join(TMP, 'p-'));
  const at = (...names: string[]) => path.join(root, ...names);
  fs.mkdirSync(at('project', '.git'), { recursive: true });
  const put = (folder: string, name: string, head = `description: Use for ${name}.`) => {
    fs.mkdirSync(at(folder, name), { recursive: true });
    fs.writeFileSync(at(folder, name, 'SKILL.md'), `---\nname: ${name}\n${head}\n---\nDo it.`);
  };
  const ask = (engine: Parameters<typeof skillsFor>[0], shareClaude = true) =>
    skillsFor(engine, at('project'), { codexHome: at('codex'), home: at('home'), shareClaude });
  const names = (text: string) => [...text.matchAll(/^- (\S+) \(/gm)].map((m) => m[1]);
  return { at, put, ask, names };
}
const ENGINES = ['anthropic', 'openai', 'antigravity'] as const;

test('every engine is told the same home for a new skill, with none there yet', () => {
  const s = setup();
  const texts = ENGINES.map((e) => s.ask(e).text);
  assert.equal(new Set(texts).size, 1);
  assert.ok(texts[0]!.includes(`${s.at('project', '.agents/skills')}/<name>/SKILL.md`));
  assert.deepEqual(s.ask('openai').folders, []);
});

test('each is named the skills it does not find by itself, wherever they were put', () => {
  const s = setup();
  s.put('project/.agents/skills', 'shared');
  s.put('project/.claude/skills', 'claudes');
  s.put('project/.codex/skills', 'codexs');
  s.put('codex/skills', 'made-by-gpt');
  s.put('home/.agents/skills', 'everywhere');
  s.put('home/.claude/skills', 'own');
  const names = (engine: (typeof ENGINES)[number], share?: boolean) => s.names(s.ask(engine, share).text).sort();
  assert.deepEqual(names('anthropic'), ['codexs', 'everywhere', 'made-by-gpt', 'shared']);
  assert.deepEqual(names('openai'), ['claudes', 'own']);
  assert.deepEqual(names('antigravity'), ['claudes', 'codexs', 'everywhere', 'made-by-gpt', 'own']);
  // The user's own Claude skills are theirs to keep back; the project's are in its repo.
  assert.deepEqual(names('openai', false), ['claudes']);
  assert.deepEqual(names('anthropic', false), names('anthropic'));
});

test('a skill it has under the same name is not named again, and one can be kept from models', () => {
  const s = setup();
  s.put('project/.agents/skills', 'both');
  s.put('project/.claude/skills', 'both');
  s.put('project/.claude/skills', 'quiet', 'description: No.\ndisable-model-invocation: true');
  s.put('project/.claude/skills', 'folded', 'description: >\n  Use to fill\n  a hole.');
  assert.deepEqual(s.names(s.ask('anthropic').text), []);
  assert.deepEqual(s.names(s.ask('openai').text), ['folded']);
  assert.match(s.ask('openai').text, /\): Use to fill a hole\./);
});
