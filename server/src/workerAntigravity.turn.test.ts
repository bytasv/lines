import test from 'node:test';
import assert from 'node:assert/strict';
import { pushAntigravity, agyTurns } from './workerAntigravity.ts';

test('invalid model refuses before launching any agent', async () => {
  let failed = '';
  await pushAntigravity(
    'invalid',
    { model: 'gpt-6-luna', cwd: process.cwd() },
    { text: 'hello' },
    {
      event: () => assert.fail(),
      ended: (_, reason) => {
        failed = reason ?? '';
      },
      approve: async () => assert.fail(),
    }
  );
  assert.match(failed, /Invalid Antigravity/);
  assert.equal(agyTurns.has('invalid'), false);
});

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('scripted ACP turn streams text and never approves a persistent grant', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lines-agy-test-'));
  const cli = join(dir, 'agy');
  const home = process.env.HOME;
  const previous = process.env.LINES_AGY_PATH;
  t.after(() => {
    if (home) process.env.HOME = home;
    else delete process.env.HOME;
    if (previous) process.env.LINES_AGY_PATH = previous;
    else delete process.env.LINES_AGY_PATH;
  });
  process.env.HOME = dir;
  process.env.LINES_AGY_PATH = cli;
  writeFileSync(
    cli,
    `#!/usr/bin/env node
if(process.argv[2]==='--version'){console.log('1.6.7');process.exit(0);}
if(process.argv[2]==='login')process.exit(0);
const send=x=>console.log(JSON.stringify({jsonrpc:'2.0',...x}));
let prompt,scenario;
const update=update=>send({method:'session/update',params:{update}});
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,result,params}=JSON.parse(line);
  if(method==='session/prompt'){
    prompt=id;
    scenario=params.prompt[0].text;
    if(scenario==='quota'){
      update({sessionUpdate:'agent_message_chunk',content:{text:'⚠ Individual quota reached. Please upgrade your subscription.'}});
      send({id:prompt,result:{stopReason:'end_turn'}});
      return;
    }
    if(scenario==='cut'){
      update({sessionUpdate:'agent_message_chunk',content:{text:'Half an ans'}});
      send({id:prompt,error:{code:-32603,message:'connection lost'}});
      return;
    }
    if(scenario==='plan'){
      const toolCall={toolCallId:'artifact',title:'File implementation_plan.md',kind:'edit',rawInput:{ArtifactMetadata:{RequestFeedback:true},Path:'/tmp/implementation_plan.md',Content:'Add tests'}};
      update({...toolCall,sessionUpdate:'tool_call',status:'in_progress'});
      send({id:93,method:'session/request_permission',params:{toolCall,options:[{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'deny'}]}});
      return;
    }
    send({id:91,method:'session/request_permission',params:{toolCall:{kind:'execute',title:'command'},options:[{kind:'allow_always',optionId:'all'}]}});
  }else if(id===91){
    if(result.outcome.outcome!=='cancelled')process.exit(1);
    send({id:92,method:'session/request_permission',params:{toolCall:{kind:'execute',title:'command'},options:[{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'deny'}]}});
  }else if(id===92){
    if(result.outcome.outcome!=='selected'||result.outcome.optionId!=='deny')process.exit(2);
    if(scenario!=='deny')update({sessionUpdate:'agent_message_chunk',content:{text:'OK'}});
    send({id:prompt,result:{stopReason:'end_turn',usage:{inputTokens:3,outputTokens:1}}});
  }else if(id===93){
    if(result.outcome.optionId!=='deny')process.exit(3);
    update({sessionUpdate:'tool_call_update',toolCallId:'artifact',status:'failed'});
    send({id:prompt,result:{stopReason:'end_turn',usage:{inputTokens:3,outputTokens:1}}});
  }else send({id,result:{protocolVersion:1,sessionId:'test-session'}});
});
`,
    { mode: 0o755 }
  );
  const events: string[] = [];
  let asks = 0;
  let error: string | undefined;
  await pushAntigravity(
    'script',
    { model: 'agy:gemini-helium', cwd: dir },
    { text: 'hello' },
    {
      event: (_, event) => events.push(event.type),
      ended: (_, e) => {
        error = e;
      },
      approve: async () => {
        asks++;
        return { behavior: 'deny' };
      },
    }
  );
  assert.equal(error, undefined);
  assert.equal(asks, 1);
  assert.deepEqual(events, [
    'agy_session',
    'stream_event',
    'stream_event',
    'stream_event',
    'assistant',
    'result',
  ]);
  for (const scenario of ['answer', 'deny', 'plan', 'quota', 'cut']) {
    const seen: string[] = [];
    let failure = '';
    await pushAntigravity(
      scenario,
      { model: 'agy:gemini-helium', cwd: dir, planning: scenario !== 'deny' },
      { text: scenario },
      {
        event: (_, event) => seen.push(event.type),
        ended: (_, reason) => {
          failure = reason ?? '';
        },
        approve: async () => ({ behavior: 'deny' }),
      }
    );
    if (scenario === 'quota') {
      assert.match(failure,/quota exhausted/);
      assert.ok(!seen.includes('result') && !seen.includes('agy_plan') && !seen.includes('assistant'));
    } else if (scenario === 'cut') {
      assert.match(failure, /connection lost/);
      assert.equal(seen.at(-1), 'assistant', 'what was streamed is kept');
      assert.ok(!seen.includes('result'));
    } else if (scenario === 'deny') {
      assert.match(failure, /denied/);
      assert.ok(!seen.includes('result'));
    } else {
      assert.equal(failure, '');
      if (scenario === 'plan') assert.deepEqual(seen, ['agy_session', 'result', 'agy_plan']);
      else {
        assert.ok(seen.includes('assistant'));
        assert.ok(!seen.includes('agy_plan'));
      }
    }
  }
});

import { agyPlanRead, mapAgyTool } from './workerAntigravity.ts';

test('Assist and Full Auto map known ACP calls and leave ambiguous calls for review', () => {
  assert.deepEqual(mapAgyTool('read', { Path: '/tmp/sample' }), {
    name: 'Read',
    input: { file_path: '/tmp/sample' },
  });
  assert.deepEqual(mapAgyTool('execute', { CommandLine: 'pwd' }), {
    name: 'Bash',
    input: { command: 'pwd' },
  });
  assert.equal(mapAgyTool('execute', { CommandLine: 'pwd', unknown: true }), undefined);
  assert.equal(mapAgyTool('edit', { Path: 'sample', Target: 'before', Replacement: 'after' })?.name, 'Edit');
  assert.equal(mapAgyTool('unknown', {}), undefined);
});

test('Gemini Plan allows research through the Lines guard and refuses writes', () => {
  const check = (CommandLine: string) => agyPlanRead(mapAgyTool('execute', { CommandLine }));
  assert.equal(check('rg -i kubi .; echo ---; rg -i image .'), true);
  assert.equal(check('ls -la .; ls -la src 2>/dev/null || true'), true);
  assert.equal(check('ls; echo test > sample.txt'), false);
  assert.equal(agyPlanRead(undefined), false);
  assert.equal(agyPlanRead(mapAgyTool('edit', { Path: 'sample.txt', Content: 'new' })), false);
});
