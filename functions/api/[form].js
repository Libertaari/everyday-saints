// The public Pages endpoint forwards only contact/testimony requests to a
// private, explicitly bound Worker. No API or mail secrets are exposed here.
export async function onRequest({request, env}) {
  const headers = {"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
  const fail = (error,status) => Response.json({error},{status,headers});
  const url = new URL(request.url);
  if (!["/api/contact","/api/testimony"].includes(url.pathname) || url.search) return fail("Not found.",404);
  if (!["GET","POST"].includes(request.method)) return new Response(null,{status:405,headers:{...headers,Allow:"GET, POST"}});
  if (!env.FORMS_MAILER?.fetch) return fail("Online submissions are temporarily unavailable. Please email contact@esaints.org.",503);
  try { return await env.FORMS_MAILER.fetch(request); }
  catch { return fail("Online submissions are temporarily unavailable. Please email contact@esaints.org.",503); }
}
