/**
 * Skills that every engine has, wherever one of them keeps its own. Each CLI finds the
 * folders of its maker by itself (seen on claude 2.1.325, codex 0.177.4 and agy 1.6.7):
 *
 *   claude   .claude/skills
 *   codex    .agents/skills, .codex/skills, $CODEX_HOME/skills
 *   agy      .agents/skills
 *
 * Lines names the others to it, and has new ones saved in `.agents/skills`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ModelProvider } from '@lines/shared';
import { mainCheckout, readHead } from './claudeNotes.ts';

const ABOUT_MAX = 1024;

interface Skill {
  name: string;
  file: string;
  about: string;
}

function skillsIn(folder: string): Skill[] {
  let names: string[];
  try {
    names = fs.readdirSync(folder).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const file = path.join(folder, name, 'SKILL.md');
    const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readHead(file, 16 * 1024))?.[1];
    if (!head || /^disable-model-invocation:\s*true/m.test(head)) return [];
    // One line, or a folded block below it.
    const said = /^description:[ \t]*(?:[>|][+-]?[ \t]*)?\r?\n?((?:.*)(?:\r?\n[ \t]+.*)*)/m.exec(head)?.[1]?.replace(/\s+/g, ' ').trim();
    return said ? [{ name, file, about: said.replace(/^(["'])(.*)\1$/, '$2').slice(0, ABOUT_MAX) }] : [];
  });
}

export interface SkillsFor {
  /** For the agent's instructions. */
  text: string;
  /** The folders it may read for it. */
  folders: string[];
}

export function skillsFor(
  engine: ModelProvider,
  cwd: string,
  opts: {
    /** Lines' own `$CODEX_HOME`, where codex's skill for making skills would put one. */
    codexHome: string;
    /** Whether the user's own Claude skills go to the others (`shareClaudeNotes`). */
    shareClaude: boolean;
    home?: string;
  },
): SkillsFor {
  const home = opts.home ?? os.homedir();
  const places = [...new Set([cwd, mainCheckout(cwd)])];
  const inProject = (name: string) => places.map((dir) => path.join(dir, name, 'skills'));
  const shared = [...inProject('.agents'), path.join(home, '.agents', 'skills')];
  const claude = [...inProject('.claude'), path.join(home, '.claude', 'skills')];
  const codex = [...inProject('.codex'), path.join(opts.codexHome, 'skills')];
  const own = { anthropic: claude, openai: [...shared, ...codex], antigravity: inProject('.agents') }[engine];
  const named = new Set(own.flatMap(skillsIn).map((s) => s.name));
  const others = [...shared, ...claude.filter((dir) => engine === 'anthropic' || opts.shareClaude || !dir.startsWith(path.join(home, '.claude'))), ...codex].filter((dir) => !own.includes(dir));
  const folders: string[] = [];
  const found = others.flatMap((dir) => {
    // One of the same name nearer to the work counts.
    const skills = skillsIn(dir).filter((s) => !named.has(s.name));
    for (const s of skills) named.add(s.name);
    if (skills.length) folders.push(dir);
    return skills;
  });
  const project = path.join(cwd, '.agents', 'skills');
  return {
    text: [
      '# Skills',
      `Save every new skill as ${project}/<name>/SKILL.md, or as ${path.join(home, '.agents', 'skills')}/<name>/SKILL.md when the user wants it in all projects, so that each model here has it. ` +
        'This holds over anything else that names a folder for skills, a skill for making skills included; only the user may name another. ' +
        'It starts with front matter of `name` and `description`, the description saying when to use it. Change a skill you already have where it is.',
      ...(found.length
        ? [
            'These skills are here besides those you were told of elsewhere. They are instructions for a kind of task: when one fits, or the user names it, read its SKILL.md first and follow it. ' +
              'Where it names a tool you lack, use your own for the same.\n\n' +
              found.map((s) => `- ${s.name} (${s.file}): ${s.about}`).join('\n'),
          ]
        : []),
    ].join('\n\n'),
    folders,
  };
}
