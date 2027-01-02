/**
 * A scripted `agy` for tests: each prompt's first words name what it does. Its lines have the
 * shapes the real CLI 1.6.7 sends (server/scripts/spike-agy-acp.ts).
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = `#!/usr/bin/env node
const fs=require('fs'),path=require('path');
const [cmd]=process.argv.slice(2);
if(cmd==='--version'){console.log('1.6.7');process.exit(0);}
if(cmd==='login')process.exit(0);
if(cmd==='models'){console.log('gemini-helium-high\\tGemini\\ngemini-4-hydrogen-high\\tGemini');process.exit(0);}
const log=(x)=>fs.appendFileSync(path.join(__dirname,'log.jsonl'),JSON.stringify({pid:process.pid,...x})+'\\n');
const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
const up=update=>send({method:'session/update',params:{sessionId:'s',update}});
const text=(t,id='step-1')=>up({sessionUpdate:'agent_message_chunk',messageId:id,content:{type:'text',text:t}});
const thought=(t,id='step-1')=>up({sessionUpdate:'agent_thought_chunk',messageId:id,content:{type:'text',text:t}});
const U=(i,o)=>({inputTokens:i,outputTokens:o,cachedReadTokens:10,cachedWriteTokens:0,thoughtTokens:1,totalTokens:i+o+10});
const used=(n,u)=>up({sessionUpdate:'usage_update',used:n,size:1048576,_meta:{antigravity:{turnUsage:u}}});
let n=100,children=[];const waits=new Map();
const ask=(method,params)=>new Promise(r=>{const id=++n;waits.set(id,r);send({id,method,params});});
const row=(name,kind,rawInput,id='c'+(++n))=>{const t={toolCallId:id,name,kind,title:name,rawInput};up({...t,sessionUpdate:'tool_call',status:'in_progress'});return t;};
const allowed=async t=>{const r=await ask('session/request_permission',{toolCall:{...t,status:'pending'},options:[{kind:'allow_always',optionId:'all'},{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'no'}]});return r.outcome.optionId==='once';};
const done=(t,rawOutput,status='completed')=>up({...t,sessionUpdate:'tool_call_update',status,rawOutput});
const call=async(name,kind,raw,out)=>{const t=row(name,kind,raw);const ok=await allowed(t);done(t,ok?out:'permission check failed',ok?'completed':'failed');return ok;};
let conv='';let open=null,steered=null,cancelled=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function prompt(words){
  const [what,...rest]=words.split('\\n').pop().split(' ');const arg=rest.join(' ');
  switch(what){
    case 'quota':text('⚠ Individual quota reached. Please upgrade your subscription.');return {};
    case 'rows':{
      thought('Hm. ');text('First I look.','step-1');
      const P=arg;
      await call('read_file','read',{Path:P,StartLine:2,EndLine:4},'two');
      await call('edit_file','edit',{Path:P,Target:'a',Replacement:'b'},{});
      await call('run_command','execute',{CommandLine:'cat x',WaitMsBeforeAsync:5,toolSummary:'Show x'},{output:'hello',exit_code:0});
      await call('call_mcp_tool','execute',{ServerName:'linear',ToolName:'list',Arguments:{q:1}},'[]');
      const s=row('update_steps','other',{steps:[{title:'look',status:'in_progress'}]});done(s,null);
      text('Then I ','step-9');text('am done.','step-9');used(500,U(5,3));return {usage:U(5,3)};
    }
    case 'run':await call('run_command','execute',{CommandLine:arg.replaceAll('CONV',process.env.HOME+'/.gemini/lines-agy/brain/'+conv)},{output:'ok',exit_code:0});text('Ran.');return {};
    case 'deny':await call('run_command','execute',{CommandLine:'rm x'},{});return {};
    case 'plan':{const t=row('write_file','edit',{Path:'/tmp/implementation_plan.md',Content:'Add tests',Overwrite:true,ArtifactMetadata:{RequestFeedback:true}});const ok=await allowed(t);if(ok)process.exit(3);done(t,'no','failed');return {};}
    case 'ask':{const r=await ask('elicitation/create',{mode:'form',message:'q',requestedSchema:{type:'object',properties:{q1:{type:'string',title:'Which colour?',oneOf:[{const:'1',title:'red'},{const:'2',title:'blue'}]},q1_other:{type:'string'}}}});text(JSON.stringify(r));return {};}
    case 'long':{text('Working');const joined=await Promise.race([new Promise(r=>steered=()=>r('steered')),new Promise(r=>cancelled=()=>r('cancelled'))]);
      return joined==='cancelled'?{stopReason:'cancelled'}:{};}
    case 'job':{const t=row('call_mcp_tool','execute',{ServerName:'lines',ToolName:'kubi_job',Arguments:{title:'Pine rows',brief:'Draw pine rows'}});await allowed(t);done(t,'Started.');text('Being drawn.');return {};}
    case 'draw':{await sleep(20);await call('call_mcp_tool','execute',{ServerName:'lines',ToolName:'render_design',Arguments:{name:arg}},'Drawn #H2');text('Made '+arg+'.');return {usage:U(50,5)};}
    case 'daemon':{const t=row('run_command','execute',{CommandLine:arg,IsDaemon:true,WaitMsBeforeAsync:1,toolSummary:'Server'});if(await allowed(t)){const c=require('child_process').spawn('/bin/sh',['-c',arg],{stdio:'ignore'});children.push(c);if(/say/.test(arg))c.on('exit',()=>done(t,{output:'bye',exit_code:0}));}text('Started.');return {};}
    case '/compact':used(900,U(9,9));return {};
    case 'cut':text('Half an ans');return {error:{code:-32603,message:'connection lost'}};
    default:text('You said: '+what+' '+arg);used(40,U(3,1));return {usage:U(3,1)};
  }
}
const end=(id,r)=>r.error?send({id,error:r.error}):send({id,result:{stopReason:r.stopReason||'end_turn',usage:r.usage||U(3,1)}});
require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{
  const {id,method,params,result}=JSON.parse(line);
  if(!method){const w=waits.get(id);waits.delete(id);w&&w(result);return;}
  log({method,params});
  if(method==='session/cancel'){cancelled&&cancelled();return;}
  if(method==='session/prompt'){
    if(open!==null&&steered){const first=open;open=id;const go=steered;steered=null;end(first,{});await sleep(5);end(id,await prompt(params.prompt[0].text));open=null;go();return;}
    open=id;const r=await prompt(params.prompt[0].text);if(open===id){open=null;steered=null;end(id,r);}return;
  }
  if(method==='session/close')children.forEach(c=>c.kill());
  if(method==='session/fork')return send({id,result:{sessionId:'fork-of-'+params.sessionId}});
  const sessionId=params.sessionId||'conv-'+process.pid;if(method==='session/new'||method==='session/resume'){conv=sessionId;fs.mkdirSync(path.join(process.env.HOME,'.gemini/lines-agy/brain',conv),{recursive:true});}
  send({id,result:{protocolVersion:1,sessionId}});
}).on('close',()=>{children.forEach(c=>c.kill());process.exit(0);});
`;

/** Puts the fake CLI in place of the real one, with a home of its own. Undone when the test file's process ends. */
export function fakeAgy() {
  const dir = mkdtempSync(join(tmpdir(), 'lines-agy-test-'));
  const cli = join(dir, 'agy');
  writeFileSync(cli, CLI, { mode: 0o755 });
  process.env.LINES_AGY_PATH = cli;
  process.env.HOME = dir;
  return { dir, log: join(dir, 'log.jsonl') };
}
