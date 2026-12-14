import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {app} from '../server.mjs';
import {snapshot} from '../agent.mjs';

async function setup(t, opts={demo:true}){
  const server=app(opts).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const call=(path,body,headers={})=>fetch(base+path,body===undefined?{headers}:{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)
  });
  return call;
}
test('demo lifecycle: create, idempotent retry, retrieve, display media',async t=>{
  const call=await setup(t);
  const body={prompt:'Create an illustration of Varkala',cmd:randomUUID()};
  const created=await call('/api/runs',body);
  assert.equal(created.status,201);
  const first=await created.json();
  assert.equal((await (await call('/api/runs',body)).json()).id,first.id);
  assert.equal((await call('/api/runs',{...body,prompt:'Changed prompt'})).status,409);
  assert.equal((await call('/api/runs',{...body,cmd:randomUUID()})).status,409);
  await delay(2000);
  const done=await (await call('/api/runs/'+first.id)).json();
  assert.equal(done.status,'completed');
  assert.equal(done.media[0].url,'/sample.svg');
  assert.equal((await call(done.media[0].url)).status,200);
});
test('asking a question keeps the same response ID when answered',async t=>{
  const call=await setup(t);
  const s=await (await call('/api/runs',{prompt:'Surprise me',cmd:randomUUID()})).json();
  assert.equal(s.pending[0].kind,'clarification');
  const result=await call('/api/runs/'+s.id+'/answer',{
    cmd:randomUUID(),input_request_id:s.pending[0].id,
    answer:{kind:'answers',answers:[{question_id:'style',selected_option_ids:['cool']}]}
  });
  assert.equal(result.status,200);
  const continued=await result.json();
  assert.equal(continued.id,s.id);
  assert.deepEqual(continued.pending,[]);
});
test('rejects bad input, foreign origins and unknown response IDs',async t=>{
  const call=await setup(t);
  assert.equal((await call('/api/runs',{prompt:'',cmd:randomUUID()})).status,400);
  assert.equal((await call('/api/runs',{prompt:'test',cmd:randomUUID()},{origin:'https://other.invalid'})).status,403);
  assert.equal((await call('/api/runs/resp_missing')).status,404);
});
test('SDK-shaped getters become explicit JSON and unsafe URLs are discarded',()=>{
  const run={id:'resp_example',status:'completed',fal:{phase:'finished'},
    get output_text(){return 'Done';}, get pending_inputs(){return [];}, get artifacts(){return [{id:'a',files:[
      {url:'https://assets.example/a.jpg',mime_type:'image/jpeg'},
      {url:'javascript:alert(1)',mime_type:'image/jpeg'},
      {url:'https://assets.example/report',mime_type:'text/html'}
    ]}];}};
  assert.deepEqual(snapshot(run).media.map(m=>m.url),['https://assets.example/a.jpg']);
  assert.equal(snapshot(run).text,'Done');
});
test('an upstream authentication failure is actionable without exposing provider internals',async t=>{
  const call=await setup(t,{provider:{async create(){throw Object.assign(new Error('private detail'),{status:401});}}});
  const r=await call('/api/runs',{prompt:'mug',cmd:randomUUID()});
  assert.equal(r.status,401);
  assert.match((await r.json()).error,/fal key/);
});
