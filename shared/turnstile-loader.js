// Cloudflare's explicit onload callback is compatible with asynchronously
// inserted scripts. Calling turnstile.ready() on an async script can throw.
export function createTurnstileLoader(scope=globalThis, doc=globalThis.document, timeoutMs=15000) {
  let pending, attempt=0;
  return function loadTurnstile() {
    if (pending) return pending;
    if (typeof scope.turnstile?.render==='function') return Promise.resolve(scope.turnstile);
    pending = new Promise((resolve,reject)=>{
      const script=doc.createElement('script');
      const callback='__esTurnstileLoaded'+(++attempt);
      let finished=false, timer;
      const finish=(error)=>{
        if (finished) return;
        finished=true;
        clearTimeout(timer);
        delete scope[callback];
        script.onerror=null;
        if(error) { script.remove(); reject(error); }
        else resolve(scope.turnstile);
      };
      scope[callback]=()=>{
        if(typeof scope.turnstile?.render!=='function') finish(new Error('Verification unavailable'));
        else finish();
      };
      script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload='+callback;
      script.async=true;
      script.onerror=()=>finish(new Error('Verification unavailable'));
      timer=setTimeout(()=>finish(new Error('Verification timed out')),timeoutMs);
      try { doc.head.append(script); }
      catch { finish(new Error('Verification unavailable')); }
    }).catch(error=>{pending=undefined;throw error;});
    return pending;
  };
}
export const loadTurnstile=createTurnstileLoader();
