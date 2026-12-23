import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mcpToolDeletes } from '@lines/shared';
import { commandDeletes } from './autoGuard.ts';
import { LINES_TOOL_MANIFEST } from './mcpWorkflowTools.ts';
import { permissionRiskOf } from './sessions.ts';

test('commandDeletes: a shell line that deletes or discards something', () => {
  for (const command of [
    'rm notes.txt',
    'rm -rf build && npm ci',
    'cd app && rm -r dist',
    'if [ -f a ]; then rm a; fi',
    "find . -name '*.log' -print0 | xargs -0 rm",
    'find . -name "*.log" -delete',
    "/bin/zsh -lc 'rm -rf dist'",
    'git push --force origin main',
    'git reset --hard HEAD~1',
    'git checkout -- src/a.ts',
    'git checkout .',
    'git restore src/a.ts',
    'git stash drop',
    'terraform destroy -auto-approve',
    'kubectl -n prod delete pod api-1',
    'aws s3 rb s3://bucket',
    'gh repo delete owner/name',
    'docker system prune -af',
    'curl -s -X DELETE https://api.example.com/items/1',
    'npx prisma migrate reset',
    'psql "$DATABASE_URL" -c "SELECT 1; DROP TABLE users"',
    `sqlite3 app.db 'delete from users'`,
  ]) {
    assert.equal(commandDeletes(command), true, command);
  }
});

test('commandDeletes: not one that only names a delete, or does something else', () => {
  for (const command of [
    'ls -la',
    'npm test',
    'git commit -m "rm -rf the old folder"',
    'grep -rn "DROP TABLE" migrations',
    'git log --grep delete',
    'gh pr create --title "Delete the step" --body "drop table"',
    'docker run --rm -it node:22 bash',
    'git checkout main',
    'git restore --staged a.ts',
    'git push origin main',
    'git stash pop',
    'kubectl apply -f app.yaml',
    'kubectl get pods | grep delete',
    'npm run delete-old',
    'psql -c "select * from deleted_users"',
  ]) {
    assert.equal(commandDeletes(command), false, command);
  }
});

test('mcpToolDeletes: by the tool, whatever its server is called', () => {
  for (const name of [
    'mcp__lines__delete_step',
    'mcp__cloudflare__d1_database_delete',
    'mcp__tracker__deleteIssue',
    'mcp__notion__notion-delete-page',
    'mcp__mongodb__drop-collection',
  ]) {
    assert.equal(mcpToolDeletes(name), true, name);
  }
  for (const name of [
    'mcp__lines__save_step',
    'mcp__drive__list_deleted_files',
    'mcp__browser__drag_and_drop',
    'mcp__delete__create_issue',
    'mcp__drive__undelete_file',
    'delete_step',
    'Bash',
  ]) {
    assert.equal(mcpToolDeletes(name), false, name);
  }
});

test("mcpToolDeletes knows both of Lines' own deletes", () => {
  const deletes = LINES_TOOL_MANIFEST.tools.map((t) => `mcp__lines__${t.name}`).filter(mcpToolDeletes);
  assert.deepEqual(deletes, ['mcp__lines__delete_workflow', 'mcp__lines__delete_step']);
});

test('permissionRiskOf: a delete outranks a doubt, and a routine call has neither', () => {
  const risk = (toolName: string, input: Record<string, unknown>, doubt = false) =>
    permissionRiskOf({ toolName, input, doubt });
  assert.equal(risk('Bash', { command: 'rm -rf build' }, true), 'destructive');
  assert.equal(risk('Bash', { command: 'rm -rf build' }), 'destructive', 'in Manual mode the guard says nothing');
  assert.equal(risk('Monitor', { command: 'rm lock' }), 'destructive');
  assert.equal(risk('mcp__lines__delete_step', { stepId: 's' }), 'destructive');
  assert.equal(risk('Bash', { command: 'sudo ls' }, true), 'caution');
  assert.equal(risk('Bash', { command: 'npm test' }), null);
  assert.equal(risk('Write', { file_path: 'a.sh', content: 'rm -rf /' }), null, 'writing the text runs nothing');
});
