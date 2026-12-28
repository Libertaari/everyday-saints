const fallback = 'Online submissions are temporarily unavailable. Please email contact@esaints.org.';
const categories = {'question':'Question','source':'Suggest a source','correction':'Correction','feedback':'Feedback','other':'Other'};
let turnstileLoad;
function loadTurnstile() {
  if (globalThis.turnstile) return Promise.resolve(globalThis.turnstile);
  if (!turnstileLoad) turnstileLoad = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => globalThis.turnstile?.ready(() => resolve(globalThis.turnstile));
    script.onerror = () => { script.remove(); turnstileLoad = undefined; reject(new Error('Verification unavailable')); };
    document.head.append(script);
  });
  return turnstileLoad;
}
function element(tag, attrs = {}, text) {
  const e = document.createElement(tag);
  for (const [key,value] of Object.entries(attrs)) e.setAttribute(key, value);
  if (text !== undefined) e.textContent = text;
  return e;
}
function buildForm(container) {
  const type = container.dataset.esForm;
  const testimony = type === 'testimony';
  const form = element('form', {class:'es-form'});
  function field(label, control) {
    const wrapper = element('label', {class:'es-form-field'}, label);
    wrapper.append(control);
    form.append(wrapper);
    return control;
  }
  if (!testimony) {
    const select = element('select', {name:'category',required:''});
    select.append(element('option',{value:'',disabled:'',selected:''},'Choose a category'));
    for (const [value,label] of Object.entries(categories)) select.append(element('option',{value},label));
    field('Category', select);
  }
  const email = field(testimony ? 'Email address (private)' : 'Your email address',
    element('input',{name:'email',type:'email',autocomplete:'email',required:'',maxlength:'254'}));
  if (testimony) {
    field('Name to display (optional)', element('input',{name:'displayName',type:'text',autocomplete:'name',maxlength:'100',placeholder:'Anonymous if left blank'}));
  }
  field(testimony ? 'Testimony title' : 'Subject', element('input',{name:'subject',type:'text',required:'',maxlength:'160'}));
  field(testimony ? 'Your testimony' : 'Message', element('textarea',{name:'message',required:'',maxlength:testimony?'12000':'5000',rows:testimony?'8':'5'}));
  if (testimony) {
    const consent = element('label',{class:'es-form-check'});
    consent.append(element('input',{type:'checkbox',name:'consent',required:''}),
      element('span',{},'I give Everyday Saints permission to publish this testimony, using my chosen display name (or anonymously), after editorial review. I understand it may be edited for clarity and will not be published automatically.'));
    form.append(consent);
  }
  const help = element('p',{class:'es-form-help'},testimony?'Your email is for private follow-up and will not appear with your testimony. Please omit sensitive personal information about yourself or others.':'Your email is used to reply to your message. Please do not include sensitive personal information.');
  help.append(' See our ',element('a',{href:'/privacy.html'},'Privacy Policy'),'.');
  const captcha = element('div',{class:'es-form-verification'});
  const status = element('p',{class:'es-form-status',role:'status','aria-live':'polite'},'');
  const submit = element('button',{class:'es-form-button',type:'submit',disabled:''}, testimony?'Submit for review':'Send message');
  const retry = element('button',{class:'es-form-button',type:'button',hidden:''},'Retry security verification');
  form.append(help,captcha,status,submit,retry);
  container.replaceChildren(form);
  let widget, token = '', sending = false, active = false, generation = 0;
  function update() { submit.disabled = !active || !token || sending; }
  function tell(message, error = false) { status.textContent = message; status.dataset.error = String(error); }
  function deactivate() {
    active = false; generation++; token = ''; update();
    if (widget !== undefined) { globalThis.turnstile?.remove(widget); widget = undefined; }
    captcha.replaceChildren();
  }
  async function activate() {
    deactivate(); active = true; const current = generation;
    retry.hidden = true; tell('Loading security verification…');
    try {
      const response = await fetch('/api/'+type,{cache:'no-store'});
      if (!response.ok) throw new Error('Unavailable');
      const {siteKey} = await response.json();
      if (typeof siteKey !== 'string' || !siteKey) throw new Error('Unavailable');
      const ts = await loadTurnstile();
      if (!active || current !== generation) return;
      widget = ts.render(captcha,{sitekey:siteKey, action:type, size:'flexible',
        callback(value) { if (active && current === generation) { token=value; tell('Security verification complete.'); update(); } },
        'expired-callback'() { if (active && current === generation) { token=''; tell('Verification expired. Please retry.'); retry.hidden=false; update(); } },
        'error-callback'() { if (active && current === generation) { token=''; tell('Security verification failed. Please retry.',true); retry.hidden=false; update(); } }
      });
    } catch {
      if (active && current === generation) { tell(fallback,true); retry.hidden=false; }
    }
  }
  retry.addEventListener('click',activate);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!active || sending || !token || !form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form));
    delete values['cf-turnstile-response'];
    if (testimony) values.consent = form.elements.consent.checked;
    values.token = token;
    sending = true; retry.hidden=true; update(); tell('Sending…');
    try {
      const response = await fetch('/api/'+type,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});
      const result = await response.json().catch(()=>({}));
      if (!response.ok || result.sent !== true) throw new Error(typeof result.error === 'string' ? result.error : 'Your message could not be sent. Please retry or email contact@esaints.org.');
      form.reset(); token=''; update();
      if (widget !== undefined) { globalThis.turnstile?.remove(widget); widget=undefined; }
      captcha.replaceChildren();
      tell(testimony?'Thank you. Your testimony was submitted for review, not published.':'Thank you. Your message has been sent.');
      retry.textContent='Send another submission'; retry.hidden=false;
    } catch (error) {
      token=''; update(); tell(error.message || fallback,true);
      if (widget !== undefined) { globalThis.turnstile?.remove(widget); widget=undefined; }
      captcha.replaceChildren(); retry.textContent='Retry security verification'; retry.hidden=false;
    } finally { sending=false; update(); }
  });
  return {activate,deactivate};
}
const contact = document.querySelector('#contact-form');
if (contact) buildForm(contact).activate();
const testimony = document.querySelector('#testimony-form');
if (testimony) {
  const dialog = document.querySelector('#testimony-dialog');
  const share = document.querySelector('#share-testimony');
  const controller = buildForm(testimony);
  share.addEventListener('click',()=>{ dialog.showModal(); controller.activate(); });
  document.querySelector('#close-testimony').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{controller.deactivate(); share.focus();});
}
const list = document.querySelector('#testimony-list');
if (list) {
  fetch('/testimonies.json',{cache:'no-cache'}).then(r=>{
    if (!r.ok) throw new Error('Unable to load'); return r.json();
  }).then(entries=>{
    if (!Array.isArray(entries)) throw new Error('Invalid list');
    const articles=entries.filter(entry=>entry && typeof entry.title==='string' && entry.title.trim() && typeof entry.text==='string' && entry.text.trim()).map(entry=>{
      const article=element('article',{class:'es-testimony'});
      article.append(element('h2',{},entry.title),element('p',{class:'es-testimony-byline'},typeof entry.name==='string'&&entry.name.trim()?entry.name:'Anonymous'),element('p',{class:'es-testimony-body'},entry.text));
      return article;
    });
    list.replaceChildren(...(articles.length?articles:[element('p',{},'No testimonies have been published yet. If you would like to share yours, use the button above.')]));
  }).catch(()=>list.replaceChildren(element('p',{},'Testimonies could not be loaded right now. Please check back later.')));
}
