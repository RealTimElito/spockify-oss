import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const entry = path.resolve(__dirname, '../dist/index.js');
const exitModule = path.resolve(__dirname, '../dist/exit.js');
async function child(args: string[], env?: NodeJS.ProcessEnv, read = true, onSpawn?: (proc: ReturnType<typeof spawn>) => void) {
  const proc = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  onSpawn?.(proc);
  let stdout = '', stderr = '';
  if (read) proc.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
  else proc.once('exit', () => proc.stdout.resume());
  proc.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  const timer = setTimeout(() => proc.kill('SIGKILL'), 15000);
  try {
    const code = await new Promise<number|null>((resolve, reject) => {
      proc.once('error', reject); proc.once('close', resolve);
    });
    return { code, stdout, stderr };
  } finally { clearTimeout(timer); proc.stdout.destroy(); proc.stderr.destroy(); }
}

test('compiled CLI lists every model through a pipe using standard OpenAI endpoints', async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'public-cli-onboarding-'));
  const ids = Array.from({ length: 2048 }, (_, i) => `fixture-${String(i).padStart(4,'0')}-${'x'.repeat(150)}`);
  const routes: string[] = [];
  const server = http.createServer((request, response) => {
    routes.push(request.url || '');
    response.setHeader('content-type','application/json');
    if (request.url === '/v1/models') {
      assert.equal(request.headers.authorization,'Bearer local-fixture');
      response.end(JSON.stringify({ data: ids.map(id => ({ id })) }));
    } else { response.statusCode = 404; response.end('{}'); }
  });
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const env = { ...process.env, XDG_CONFIG_HOME: temporary, SPOCKIFY_API_KEY:'local-fixture', SPOCKIFY_BASE_URL:base };
    const result = await child([entry,'models','--base-url',base],env);
    assert.equal(result.code,0,result.stderr);
    assert.ok(Buffer.byteLength(result.stdout)>65536);
    for (const id of ids) assert.ok(result.stdout.includes(id),id);
    assert.ok(routes.includes('/v1/models')); assert.ok(!routes.includes('/openai/models'));
    const whoami = await child([entry,'whoami','--base-url',base],env);
    assert.equal(whoami.code,0); assert.match(whoami.stdout,/redacted/);
    assert.ok(!whoami.stdout.includes('local-fi'));
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(temporary,{recursive:true,force:true}); }
});

test('output drain retains large stdout, stderr and nonzero exit status', async () => {
  const script = `const {exitAfterOutput}=require(${JSON.stringify(exitModule)});process.stdout.write('o'.repeat(1048576));process.stderr.write('e'.repeat(1048576));exitAfterOutput(7);`;
  const result = await child(['-e',script]);
  assert.equal(result.code,7); assert.equal(result.stdout,'o'.repeat(1048576)); assert.equal(result.stderr,'e'.repeat(1048576));
});

test('unread output has a finite drain deadline and cannot report success', async () => {
  const script = `const {exitAfterOutput}=require(${JSON.stringify(exitModule)});process.stdout.write('x'.repeat(16777216));exitAfterOutput(0,100);`;
  const result = await child(['-e',script],undefined,false);
  assert.equal(result.code,1);
});

test('compiled CLI completes read, edit and test through a compatible streaming provider', async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'public-cli-coding-'));
  fs.writeFileSync(path.join(temporary,'answer.js'), 'module.exports = 41;\n');
  const requests: any[] = [];
  const turns = [
    { name:'read_file', args:{path:'answer.js'} },
    { name:'edit_file', args:{path:'answer.js',old_string:'41',new_string:'42'} },
    { name:'run_tests', args:{command:`node -e "require('node:assert/strict').equal(require('./answer.js'),42)"`} },
  ];
  const server = http.createServer((request, response) => {
    if (request.url !== '/v1/chat/completions') { response.writeHead(404); response.end('{}'); return; }
    let body=''; request.on('data',part => body+=part);
    request.on('end',() => {
      const payload=JSON.parse(body); requests.push(payload);
      const turn=turns[requests.length-1];
      const delta=turn ? {tool_calls:[{index:0,id:`coding-${requests.length}`,type:'function',function:{name:turn.name,arguments:JSON.stringify(turn.args)}}]} : {content:'Changed answer.js to 42 and verified it with the requested test.'};
      if (payload.stream) {
        response.writeHead(200,{'content-type':'text/event-stream'});
        response.end(`data: ${JSON.stringify({choices:[{index:0,delta,finish_reason:null}]})}\n\ndata: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:turn?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
      } else {
        response.writeHead(200,{'content-type':'application/json'});
        response.end(JSON.stringify({choices:[{message:{role:'assistant',...delta},finish_reason:turn?'tool_calls':'stop'}]}));
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const base=`http://127.0.0.1:${(server.address() as any).port}`;
    const env={...process.env,XDG_CONFIG_HOME:temporary,SPOCKIFY_HOME:path.join(temporary,'.spockify'),SPOCKIFY_API_KEY:'local-fixture',SPOCKIFY_BASE_URL:base};
    const result=await child([entry,'agent','--mode','build','--yolo','--max-turns','6','--cwd',temporary,'--model','release-fixture-model','--base-url',base,'Read answer.js, change 41 to 42, then run its Node assertion.'],env);
    assert.equal(result.code,0,result.stderr);
    assert.equal(fs.readFileSync(path.join(temporary,'answer.js'),'utf8'),'module.exports = 42;\n');
    assert.ok(requests.length>=4 && requests.length<=6, `bounded completion: ${requests.length} turns`);
    for (let i=1;i<4;i++) {
      const results=requests[i].messages.filter((message:any)=>message.role==='tool');
      assert.ok(results.some((message:any)=>message.tool_call_id===`coding-${i}`),`tool result ${i} preserved`);
    }
    const finalResults=requests[3].messages.filter((message:any)=>message.role==='tool');
    assert.ok(finalResults.some((message:any)=>message.tool_call_id==='coding-3' && !/"ok":false/.test(message.content)));
  } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); fs.rmSync(temporary,{recursive:true,force:true}); }
});

for (const outcome of ['exhausted','closed-input','cancelled'] as const) test(`compiled CLI reports ${outcome} as nonzero`, async () => {
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'public-cli-outcome-'));
  fs.writeFileSync(path.join(temporary,'TASK.md'),'synthetic fixture only');
  let calls=0;
  let running: ReturnType<typeof spawn> | undefined;
  const server=http.createServer((request,response)=>{
    request.resume();request.on('end',()=>{
      if(request.url!=='/v1/chat/completions'){response.writeHead(404);response.end('{}');return;}
      calls++;
      if(outcome==='cancelled'){setTimeout(()=>running?.kill('SIGINT'),25);return;}
      const call=outcome==='closed-input'?{name:'ask_user',arguments:JSON.stringify({prompt:'Which fixture?'})}:{name:'read_file',arguments:JSON.stringify({path:'TASK.md'})};
      response.writeHead(200,{'content-type':'text/event-stream'});
      response.end('data: '+JSON.stringify({choices:[{index:0,delta:{tool_calls:[{index:0,id:'last-call',type:'function',function:call}]},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const base=`http://127.0.0.1:${(server.address() as any).port}`;
    const env={...process.env,XDG_CONFIG_HOME:temporary,SPOCKIFY_HOME:path.join(temporary,'.spockify'),SPOCKIFY_API_KEY:'local-fixture',SPOCKIFY_BASE_URL:base};
    const result=await child([entry,'agent','Complete the fixture.','--model','release-fixture-model','--think','off','--yolo','--max-turns',outcome==='closed-input'?'3':'1','--cwd',temporary,'--base-url',base],env,true,proc=>{running=proc;});
    assert.equal(result.code,outcome==='closed-input'?1:outcome==='cancelled'?130:2,result.stderr);
    assert.equal(calls,1);
    if(outcome==='closed-input')assert.match(result.stdout+result.stderr,/stdin is closed.*Rerun interactively/);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));fs.rmSync(temporary,{recursive:true,force:true});}
});
