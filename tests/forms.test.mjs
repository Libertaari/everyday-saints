import test from 'node:test';
import assert from 'node:assert/strict';
import {handleForm,validateSubmission} from '../workers/forms-mailer/index.mjs';

const origin='https://preview.example.org';
const email='visitor@example.org';
const contact={email,subject:'Hello',message:'Test message',category:'feedback',token:'token'};
const testimony={email,subject:'Testimony',message:'Testimony text',displayName:'',consent:true,token:'token'};
const request=(action,value,headers={})=>new Request(origin+'/api/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1',...headers},body:JSON.stringify(value)});
const mock=()=>{
  const sent=[];
  const env={FORMS_HOSTNAMES:'preview.example.org',TURNSTILE_SITE_KEY:'public-test-key',TURNSTILE_SECRET:'secret-test-key',FORMS_DESTINATION:'owner@example.org',EMAIL:{send:async mail=>sent.push(mail)},FORMS_RATE_LIMITER:{limit:async()=>({success:true})}};
  const verify=action=>async()=>Response.json({success:true,hostname:'preview.example.org',action});
  return {env,sent,verify};
};
test('only the public widget key is returned, binds exact hosts',async()=>{
  const {env}=mock();
  const r=await handleForm(new Request(origin+'/api/contact'),env);
  assert.deepEqual(await r.json(),{siteKey:'public-test-key'});
  assert.equal((await handleForm(new Request('https://other.example.org/api/contact'),env)).status,503);
  assert.equal((await handleForm(new Request(origin+'/api/testimony'),{})).status,503);
});
test('contact uses fixed addressing and categorized subject',async()=>{
  const {env,sent,verify}=mock();
  const r=await handleForm(request('contact',{...contact,to:'attacker@example.org'}),env,verify('contact'));
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{sent:true});
  assert.equal(sent.length,1);assert.equal(sent[0].to,env.FORMS_DESTINATION);assert.equal(sent[0].from,'forms@esaints.org');assert.equal(sent[0].replyTo,email);assert.equal(sent[0].subject,'[Contact: Feedback] Hello');
});
test('testimony is emailed for review, anonymous name default, explicit consent',async()=>{
  const {env,sent,verify}=mock();
  const r=await handleForm(request('testimony',testimony),env,verify('testimony'));
  assert.equal(r.status,200);assert.match(sent[0].text,/Requested public name: Anonymous/);assert.match(sent[0].text,/Unpublished testimony/);
  assert.equal((await handleForm(request('testimony',{...testimony,consent:false}),env,verify('testimony'))).status,400);
  assert.equal(sent.length,1);
});
test('origin, content type, invalid data and header injection rejected',async()=>{
  const {env,sent,verify}=mock();
  assert.equal((await handleForm(request('contact',contact,{Origin:'https://other.example.org'}),env,verify('contact'))).status,403);
  assert.equal((await handleForm(request('contact',contact,{'Content-Type':'text/plain'}),env,verify('contact'))).status,415);
  for(const value of [{...contact,subject:'hi\nBcc: evil@example.org'},{...contact,email:'a@example.org,b@example.org'},{...contact,category:'constructor'},{...contact,message:'x'.repeat(5001)}]) assert.equal((await handleForm(request('contact',value),env,verify('contact'))).status,400);
  assert.equal((await handleForm(request('contact',{...contact,message:'x'.repeat(65000)}),env,verify('contact'))).status,413);
  assert.equal(sent.length,0);
});
test('CAPTCHA must match hostname, action and success',async()=>{
  const {env,sent}=mock();
  for(const result of [{success:false},{success:true,hostname:'other.example.org',action:'contact'},{success:true,hostname:'preview.example.org',action:'testimony'}]) {
    assert.equal((await handleForm(request('contact',contact),env,async()=>Response.json(result))).status,403);
  }
  assert.equal(sent.length,0);
});
test('rate limit and failed delivery never claim success',async()=>{
  const {env,sent,verify}=mock();
  env.FORMS_RATE_LIMITER.limit=async()=>({success:false});
  assert.equal((await handleForm(request('contact',contact),env,verify('contact'))).status,429);
  env.FORMS_RATE_LIMITER.limit=async()=>({success:true});
  env.EMAIL.send=async()=>{throw new Error('private provider error')};
  const r=await handleForm(request('contact',contact),env,verify('contact'));
  assert.equal(r.status,502);assert.doesNotMatch(JSON.stringify(await r.json()),/private provider error/);assert.equal(sent.length,0);
});
test('testimony rejects unbounded name, control characters and oversized body',()=>{
  assert.equal(validateSubmission({...testimony,displayName:'x'.repeat(101)},'testimony'),null);
  assert.equal(validateSubmission({...testimony,displayName:'abc\rdef'},'testimony'),null);
  assert.equal(validateSubmission({...testimony,message:'x'.repeat(12001)},'testimony'),null);
});

test('Pages forwards both configured forms unchanged to the private Worker', async () => {
  const {onRequest} = await import('../functions/api/[form].js');
  const {env,sent,verify} = mock();
  for (const [action,payload] of [['contact',contact],['testimony',testimony]]) {
    const service = {FORMS_MAILER:{fetch:async req => {
      assert.equal(new URL(req.url).hostname,'preview.example.org');
      return handleForm(req,env,verify(action));
    }}};
    const get = await onRequest({request:new Request(origin+'/api/'+action),env:service});
    assert.deepEqual(await get.json(),{siteKey:'public-test-key'});
    assert.equal(get.headers.get('cache-control'),'no-store');
    const post = await onRequest({request:request(action,payload),env:service});
    assert.deepEqual(await post.json(),{sent:true});
  }
  assert.equal(sent.length,2);
});
test('Pages rejects unknown routes, query strings, and unsupported methods before forwarding', async () => {
  const {onRequest} = await import('../functions/api/[form].js');
  let calls = 0;
  const env={FORMS_MAILER:{fetch:async()=>{calls++;return Response.json({sent:true});}}};
  for(const path of ['/api/other','/api/contact?unexpected=1','/api/testimony/']) {
    assert.equal((await onRequest({request:new Request(origin+path),env})).status,404);
  }
  const r=await onRequest({request:new Request(origin+'/api/contact',{method:'PUT'}),env});
  assert.equal(r.status,405);
  assert.equal(r.headers.get('allow'),'GET, POST');
  assert.equal(calls,0);
});
test('Pages fails closed when its binding is missing or throws', async () => {
  const {onRequest} = await import('../functions/api/[form].js');
  for (const env of [{},{FORMS_MAILER:{fetch:async()=>{throw new Error('private backend details');}}}]) {
    for (const req of [new Request(origin+'/api/contact'),request('testimony',testimony)]) {
      const r = await onRequest({request:req,env});
      assert.equal(r.status,503);
      assert.equal(r.headers.get('cache-control'),'no-store');
      assert.match((await r.json()).error,/contact@esaints\.org/);
    }
  }
});
test('private Worker rejects missing client IP and failed rate limiter',async()=>{
  const {env,sent,verify}=mock();
  const noIP=request('contact',contact);
  noIP.headers.delete('CF-Connecting-IP');
  assert.equal((await handleForm(noIP,env,verify('contact'))).status,503);
  env.FORMS_RATE_LIMITER.limit=async()=>{throw new Error('private limiter details');};
  assert.equal((await handleForm(request('contact',contact),env,verify('contact'))).status,503);
  assert.equal(sent.length,0);
});
test('Turnstile is called with fixed endpoint and refuses redirects', async()=>{
  const {env,sent}=mock();
  let call;
  const response=await handleForm(request('contact',contact),env,async(url,init)=>{
    call={url,init};
    return new Response(null,{status:302,headers:{Location:'https://other.example.org'}});
  });
  assert.equal(call.url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(call.init.redirect,'error');
  assert.equal(call.init.body.get('response'),'token');
  assert.equal(response.status,403);
  assert.equal(sent.length,0);
});
test('deployment configuration keeps mailer private and isolates its sender and rate limit', async()=>{
  const {readFile}=await import('node:fs/promises');
  const config=JSON.parse((await readFile(new URL('../workers/forms-mailer/wrangler.jsonc',import.meta.url),'utf8')).replace(/^\s*\/\/.*$/gm,''));
  assert.equal(config.name,'esaints-contact-mailer');
  assert.equal(config.main,'index.mjs');
  assert.equal(config.workers_dev,false);
  assert.equal(config.preview_urls,false);
  assert.deepEqual(config.send_email,[{name:'EMAIL',allowed_sender_addresses:['forms@esaints.org']}]);
  assert.equal(config.ratelimits[0].namespace_id,'77115002');
  assert.deepEqual(config.ratelimits[0].simple,{limit:5,period:60});
  assert.equal(config.keep_vars,true);
});

function loaderHarness() {
  const scope={}, scripts=[];
  const doc={createElement:()=>({remove(){this.removed=true;}}),head:{append(script){scripts.push(script);}}};
  return {scope,doc,scripts};
}
test('async Turnstile loader waits for the explicit onload callback, never ready()',async()=>{
  const {createTurnstileLoader}=await import('../shared/turnstile-loader.js');
  const {scope,doc,scripts}=loaderHarness();
  const load=createTurnstileLoader(scope,doc,1000);
  const p=load();
  assert.equal(load(),p);
  assert.equal(scripts.length,1);
  assert.equal(scripts[0].async,true);
  const url=new URL(scripts[0].src);
  assert.equal(url.origin,'https://challenges.cloudflare.com');
  assert.equal(url.searchParams.get('render'),'explicit');
  const key=url.searchParams.get('onload');
  scope.turnstile={render(){},ready(){throw new Error('ready() is incompatible with async script');}};
  scope[key]();
  assert.equal(await p,scope.turnstile);
  assert.equal(scope[key],undefined);
  assert.equal(await load(),scope.turnstile);
  assert.equal(scripts.length,1);
});
test('async Turnstile loader rejects failed script and permits retry',async()=>{
  const {createTurnstileLoader}=await import('../shared/turnstile-loader.js');
  const {scope,doc,scripts}=loaderHarness();
  const load=createTurnstileLoader(scope,doc,1000);
  const first=load();
  scripts[0].onerror();
  await assert.rejects(first,/Verification unavailable/);
  assert.equal(scripts[0].removed,true);
  const second=load();
  assert.equal(scripts.length,2);
  const key=new URL(scripts[1].src).searchParams.get('onload');
  scope.turnstile={render(){}};
  scope[key]();
  assert.equal(await second,scope.turnstile);
});
test('async Turnstile loader times out instead of spinning forever',async()=>{
  const {createTurnstileLoader}=await import('../shared/turnstile-loader.js');
  const {scope,doc,scripts}=loaderHarness();
  const load=createTurnstileLoader(scope,doc,5);
  await assert.rejects(load(),/Verification timed out/);
  assert.equal(scripts[0].removed,true);
  assert.equal(scope[new URL(scripts[0].src).searchParams.get('onload')],undefined);
});
