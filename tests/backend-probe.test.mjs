import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectHealth, probeBackend } from '../services/backendProbe.ts';

const body = { status: 'ok', api_configured: true, team_access_required: true };
const ok = (fields={}) => Response.json({ ...body, ...fields });
test('502 and 503 recover on bounded health GET, never a paid request', async () => {
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push([url, opts.method]);
    return [new Response(null,{status:502}), new Response(null,{status:503}), ok()][calls.length-1];
  };
  assert.deepEqual(await probeBackend('/api/health', new AbortController().signal, fetcher, [0,0]), {status:'ready',teamAccessRequired:true,weeklyProjects:false,referenceImagesAllowed:true});
  assert.deepEqual(calls, Array(3).fill(['/api/health','GET']));
});
test('SPA HTML with 200 never counts as readiness or ungated access', async () => {
  const result = await inspectHealth(new Response('<html>',{headers:{'content-type':'text/html'}}));
  assert.deepEqual(result, {kind:'terminal',info:{status:'unavailable',teamAccessRequired:null}});
});
test('missing team flag and misconfigured API are not ready', async () => {
  const missing = await inspectHealth(Response.json({status:'ok',api_configured:true}));
  assert.deepEqual(missing.info,{status:'unavailable',teamAccessRequired:null});
  const noKey = await inspectHealth(ok({api_configured:false}));
  assert.deepEqual(noKey.info,{status:'unavailable',teamAccessRequired:true,weeklyProjects:false,referenceImagesAllowed:true});
});
test('ordinary 403 neither retries nor becomes ready', async () => {
  let n=0;
  assert.equal((await probeBackend('/api/health',new AbortController().signal,async()=>{n++;return new Response(null,{status:403});},[0,0])).status,'unavailable');
  assert.equal(n,1);
});
test('network loss eventually stops and leaves access unknown', async () => {
  let n=0;
  const r=await probeBackend('/api/health',new AbortController().signal,async()=>{n++;throw new Error('test');},[0]);
  assert.deepEqual(r,{status:'offline',teamAccessRequired:null});
  assert.equal(n,2);
});
test('abort during retry delay stops the sequence', async () => {
  let n=0; const c=new AbortController();
  const r=await probeBackend('/api/health',c.signal,async()=>{n++; setTimeout(()=>c.abort(),1); return new Response(null,{status:503});},[1000]);
  assert.equal(n,1); assert.equal(r.status,'offline');
});

test('flags for the actual private studio remain supported', async () => {
  const r=await inspectHealth(ok({weekly_projects:true,reference_image_allowed:false}));
  assert.deepEqual(r.info,{status:'ready',teamAccessRequired:true,weeklyProjects:true,referenceImagesAllowed:false});
});
