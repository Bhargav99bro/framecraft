import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createProvider, snapshot, terminal} from './agent.mjs';

const assets = new Map([
  ['/',['index.html','text/html']], ['/app.js',['app.js','text/javascript']],
  ['/style.css',['style.css','text/css']], ['/sample.svg',['sample.svg','image/svg+xml']]
]);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const error = (status,message)=>Object.assign(new Error(message),{httpStatus:status});
async function jsonBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw error(415,'Expected JSON.');
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (Buffer.byteLength(data)>16_384) throw error(413,'That request is too long.');
  }
  try { const parsed=JSON.parse(data); if (!parsed || typeof parsed!=='object'||Array.isArray(parsed)) throw 0; return parsed; }
  catch { throw error(400,'Invalid request.'); }
}
export function app({demo=false, key, provider=createProvider({demo,key})}={}) {
  // Single-user review build, bound to loopback by the CLI. No public deployment.
  const owned = new Set();
  const requests = new Map();
  let active;
  let creating = false;
  const present = r => {
    const data = snapshot(r);
    if (demo) for (const item of data.media) item.url='/sample.svg';
    return data;
  };
  return createServer(async (req,res)=>{
    const json = (status,body) => {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(body));
    };
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https:; media-src https:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if (!/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(req.headers.host??''))
        throw error(403,'Use the local address printed by the server.');
      const {pathname} = new URL(req.url,'http://localhost');
      const asset = assets.get(pathname);
      if (req.method==='GET' && asset) {
        const [file,type]=asset;
        const bytes=await readFile(new URL('./public/'+file,import.meta.url));
        res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'}); return res.end(bytes);
      }
      if (req.headers['sec-fetch-site']==='cross-site' || (req.headers.origin && req.headers.origin !== 'http://'+req.headers.host))
        throw error(403,'Open requests from this app only.');
      if (req.method==='GET' && pathname==='/api/config') return json(200,{demo});
      if (req.method==='POST' && pathname==='/api/runs') {
        const {prompt,previous=null,cmd}=await jsonBody(req);
        if (typeof prompt!=='string'||!prompt.trim()||prompt.length>1500||typeof cmd!=='string'||!uuid.test(cmd))
          throw error(400,'Enter a creative brief of 1–1,500 characters.');
        const existing=requests.get(cmd);
        if (existing) {
          if (existing.prompt!==prompt||existing.previous!==previous) throw error(409,'This retry changed the original request.');
          return json(200,present(await provider.get(existing.id)));
        }
        if (previous!==null && !owned.has(previous)) throw error(404,'Earlier run not found. Start a new chat.');
        if (creating) throw error(409,'Another request is being sent.');
        creating=true;
        try {
          if (active && !terminal.has((await provider.get(active)).status))
            throw error(409,'Finish the current run before starting another.');
          const r = await provider.create(prompt.trim(),previous,cmd);
          owned.add(r.id); active=r.id;
          requests.set(cmd,{id:r.id,prompt,previous});
          return json(201,present(r));
        } finally { creating=false; }
      }
      const match=/^\/api\/runs\/([A-Za-z0-9_-]{1,160})(\/answer)?$/.exec(pathname);
      if (match && owned.has(match[1])) {
        const [,id,answer]=match;
        if (req.method==='GET'&&!answer) return json(200,present(await provider.get(id)));
        if (req.method==='POST'&&answer) {
          const {cmd,input_request_id,answer}=await jsonBody(req);
          if(typeof cmd!=='string'||!uuid.test(cmd)||typeof input_request_id!=='string'||
            !['answers','approval'].includes(answer?.kind)) throw error(400,'That answer is not valid.');
          return json(200,present(await provider.answer(id,{input_request_id,answer},cmd)));
        }
      }
      return json(404,{error:'Run or page not found. If the server restarted, start a new chat.'});
    } catch (e) {
      const upstream = e.status ?? e.statusCode;
      if (e.httpStatus) return json(e.httpStatus,{error:e.message});
      const reason = {
        401:'The fal key was rejected. Verify it in your local .env.',
        402:'fal did not accept billing for this run. Check your credits.',
        403:'fal denied access. Check that your key has the AGENT preset.',
        404:'This response is no longer available.',
        409:'The run changed. Refresh its status before sending another answer.',
        422:'fal rejected that request. Check the prompt or current question.',
        429:'fal is rate-limiting requests. Wait a moment and retry.'
      }[upstream];
      return json(reason?upstream:502,{error:reason??'Could not reach fal or confirm the result. Retry the same request.'});
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const demo=process.env.DEMO_MODE==='1';
  const port=Number(process.env.PORT??4173);
  if (!demo && !process.env.FAL_KEY) {
    console.error('Missing FAL_KEY. Copy .env.example to .env for demo mode, or configure an AGENT-preset key for live mode.');
    process.exitCode=1;
  } else {
    app({demo,key:process.env.FAL_KEY}).listen(port,'127.0.0.1',()=>{
      console.log('Framecraft at http://127.0.0.1:'+port+' ('+(demo?'sample demo':'live fal Agent')+')');
    });
  }
}
