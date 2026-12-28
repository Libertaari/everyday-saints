const sender = 'forms@esaints.org';
const unavailable = 'Online submissions are temporarily unavailable. Please email contact@esaints.org.';
const categories = {question:'Question',source:'Source Suggestion',correction:'Correction',feedback:'Feedback',other:'Other'};
const limits = {bytes:64000,email:254,subject:160,name:100,contact:5000,testimony:12000,token:2048};
const headerControls = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const bodyControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function json(body,status=200,headers={}) {
  return Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
}
function error(message,status,headers) { return json({error:message},status,headers); }
function validEmail(value) {
  return typeof value==='string' && value.length<=limits.email && !/\s/u.test(value) &&
    /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(value) &&
    !value.startsWith('.') && !value.includes('..') && !value.includes('.@') && value.split('@')[0].length<=64;
}
export function validateSubmission(value, action) {
  if (!['contact','testimony'].includes(action) || !value || typeof value!=='object' || Array.isArray(value)) return null;
  const {email,subject,message,token,category,displayName,consent}=value;
  if (!validEmail(email) || typeof subject!=='string' || !subject.trim() || subject.length>limits.subject || headerControls.test(subject) ||
      typeof message!=='string' || !message.trim() || message.length>limits[action] || bodyControls.test(message) ||
      typeof token!=='string' || !token || token.length>limits.token || headerControls.test(token)) return null;
  if(action==='testimony') {
    if(consent!==true || typeof displayName!=='string' || displayName.length>limits.name || headerControls.test(displayName)) return null;
    return {email,token,subject:'[Testimony Submission] '+subject.trim(),text:'Unpublished testimony submitted for review\nPrivate reply email: '+email+'\nRequested public name: '+(displayName.trim()||'Anonymous')+'\nPublication permission: granted, subject to editorial review\n\nTitle: '+subject.trim()+'\n\n'+message.trim()};
  }
  if(action!=='contact' || typeof category!=='string' || !Object.hasOwn(categories,category)) return null;
  return {email,token,subject:'[Contact: '+categories[category]+'] '+subject.trim(),text:'Everyday Saints contact form\nPrivate reply email: '+email+'\n\n'+message.trim()};
}
async function readBoundedJson(request) {
  const length=request.headers.get('Content-Length');
  if(length!==null && (!/^\d+$/.test(length) || Number(length)>limits.bytes)) throw new RangeError();
  if(!request.body) throw new SyntaxError();
  const reader=request.body.getReader(),chunks=[]; let count=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      count+=value.byteLength;
      if(count>limits.bytes) {await reader.cancel();throw new RangeError();}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(count);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function configured(env,hostname) {
  const hosts=String(env.FORMS_HOSTNAMES||'').split(',').map(host=>host.trim().toLowerCase());
  return Boolean(hosts.includes(hostname) && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET && validEmail(env.FORMS_DESTINATION) && env.EMAIL?.send && env.FORMS_RATE_LIMITER?.limit);
}
export async function handleForm(request,env,verifyFetch=fetch) {
  const url=new URL(request.url);
  const action=url.pathname==='/api/testimony'?'testimony':url.pathname==='/api/contact'?'contact':null;
  if(!action || url.search) return error('Not found.',404);
  if(!['GET','POST'].includes(request.method)) return error('Method not allowed.',405,{Allow:'GET, POST'});
  if(!configured(env,url.hostname)) return error(unavailable,503);
  if(request.method==='GET') return json({siteKey:env.TURNSTILE_SITE_KEY});
  if(request.headers.get('Origin')!==url.origin) return error('Invalid request origin.',403);
  if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json') return error('Invalid request format.',415);
  const ip=request.headers.get('CF-Connecting-IP');
  if(!ip) return error(unavailable,503);
  try {
    if(!(await env.FORMS_RATE_LIMITER.limit({key:ip})).success) return error('Too many submissions. Please wait a minute and try again.',429,{'Retry-After':'60'});
  } catch {return error(unavailable,503);}
  let value;
  try {value=await readBoundedJson(request);}
  catch(cause) {return error(cause instanceof RangeError?'Message is too large.':'Invalid message.',cause instanceof RangeError?413:400);}
  const submission=validateSubmission(value,action);
  if(!submission) return error('Please check all required fields and try again.',400);
  try {
    const response=await verifyFetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',redirect:'error',body:new URLSearchParams({secret:env.TURNSTILE_SECRET,response:submission.token,remoteip:ip})
    });
    const result=await response.json();
    if(!response.ok || result.success!==true || result.hostname!==url.hostname || result.action!==action) return error('Security verification failed. Please try again.',403);
  } catch {return error('Security verification failed. Please try again.',403);}
  try {
    await env.EMAIL.send({from:sender,to:env.FORMS_DESTINATION,replyTo:submission.email,subject:submission.subject,text:submission.text});
  } catch {return error('Your message could not be sent. Please try again or email contact@esaints.org.',502);}
  return json({sent:true});
}
export default {fetch(request,env){return handleForm(request,env);}};
