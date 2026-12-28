# Contact and testimony forms

The Contact page and the **Share yours** dialog on Testimonies reuse the SearchMe.games form architecture with Everyday Saints styling. The public Pages endpoints are `/api/contact` and `/api/testimony`. A private service-bound Worker sends plain-text email to a configured recipient, with the visitor's validated address as Reply-To. The sender is fixed to `forms@esaints.org`. No submission is published automatically.

## Cloudflare setup (preview first)

This PR includes code but does not create or change Cloudflare resources.

1. Enable outbound Cloudflare Email Sending for esaints.org and authorize forms@esaints.org; keep existing inbound Email Routing intact. Check the existing sender and DNS settings before making any changes. Verify the desired destination where required, and configure `FORMS_DESTINATION` as a Worker secret.
2. Create a managed Turnstile widget for the exact Pages preview hostname(s) being tested. Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` on the private Worker (secret for the latter). Use the appropriate production hostname(s) for production only when approved. No credentials go in Git or client-side code.
3. Deploy from the repository root with `npx wrangler deploy --config workers/forms-mailer/wrangler.jsonc`. Verify the rate-limit namespace ID is unique within your account before deploying. In the Worker dashboard, set `FORMS_HOSTNAMES` to the comma-separated, exact authorized hostnames, without scheme/path. Keep workers.dev and preview URLs disabled.
4. Bind the Pages preview environment's service binding name `FORMS_MAILER` to Worker `everyday-saints-forms-mailer`. Confirm the preview hostname is on both hostname allowlists, redeploy preview if needed, and verify both `GET /api/contact` and `GET /api/testimony` return only a public siteKey.
5. With explicit approval, test one contact and one testimony submission, verify arrival, Reply-To, and the mail labels below. Confirm an incorrect CAPTCHA fails without sending. Confirm the testimony is not in the public list.
6. After approval, authorize production hosts (esaints.org and www.esaints.org if used), configure the production Pages service binding and production Turnstile settings, then redeploy and verify. Until configured, forms remain unavailable and display the email fallback; other pages and feed are independent.

Suggested Gmail filters: subject contains `[Contact:` or `[Testimony Submission]`.

## Publishing approved testimonies

`testimonies.json` is initially an empty array. After reviewing a submission and checking consent, the administrator can add approved entries to that file and publish through the normal PR process. Only include the agreed public name or Anonymous, title, and approved body:

```json
[
  {
    "title": "Example title",
    "name": "Anonymous",
    "text": "Example approved testimony text."
  }
]
```

This example is not published content. Never commit original submission emails, email addresses, IPs, CAPTCHA tokens, or other private information. The front end inserts all approved text as plain text, not HTML. Remove or correct the corresponding entry if a valid request is accepted.

## Tests

Run `node --test tests/forms.test.mjs`. These mock CAPTCHA and mail delivery; no email is sent.
