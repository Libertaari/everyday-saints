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
