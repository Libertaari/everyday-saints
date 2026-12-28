# Contact and testimony forms

The Contact page and the **Share yours** dialog on Testimonies reuse the SearchMe.games form architecture with Everyday Saints styling. The public Pages endpoints are `/api/contact` and `/api/testimony`. A private service-bound Worker sends plain-text email to a configured recipient, with the visitor's validated address as Reply-To. The sender is fixed to `forms@esaints.org`. No submission is published automatically.

## Cloudflare setup (preview first)

The Worker is named `esaints-contact-mailer` and serves both forms. The code is in `workers/forms-mailer/`; do not create a second mailer or change the Pages project. This PR does not create or change Cloudflare resources.

1. Enable outbound Cloudflare Email Sending for esaints.org and authorize forms@esaints.org; keep existing inbound Email Routing intact. Check the existing sender and DNS settings before making any changes. Verify the desired destination where required, and configure `FORMS_DESTINATION` as a Worker secret.
2. Create a managed Turnstile widget for the exact Pages preview hostname(s) being tested. Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` on the private Worker (secret for the latter). Use the appropriate production hostname(s) for production only when approved. No credentials go in Git or client-side code.
3. After this PR is approved and merged, create the private Worker via Workers & Pages > Create application > From Git repository. Select the existing `Libertaari/everyday-saints` repository, not the Pages project, and use the settings below. Verify the rate-limit namespace ID `77115002` is unique within your account (the SearchMe mailer uses `77115001`). In the Worker dashboard, set `FORMS_HOSTNAMES` to the comma-separated, exact authorized hostnames, without scheme/path. Keep workers.dev and version URLs disabled.
4. Bind the Pages preview environment's service binding name `FORMS_MAILER` to Worker `esaints-contact-mailer`. Confirm the preview hostname is on both hostname allowlists, redeploy preview if needed, and verify both `GET /api/contact` and `GET /api/testimony` return only a public siteKey.
5. With explicit approval, test one contact and one testimony submission, verify arrival, Reply-To, and the mail labels below. Confirm an incorrect CAPTCHA fails without sending. Confirm the testimony is not in the public list.
6. After approval, authorize production hosts (esaints.org and www.esaints.org if used), configure the production Pages service binding and production Turnstile settings, then redeploy and verify. Until configured, forms remain unavailable and display the email fallback; other pages and feed are independent.

Suggested Gmail filters: sender `forms@esaints.org` plus subject tags `[Contact: Question]`, `[Contact: Source Suggestion]`, `[Contact: Correction]`, `[Contact: Feedback]`, `[Contact: Other]`, or `[Testimony Submission]`. Keep the direct-contact alias filter.

### Git-connected Worker build settings

| Setting | Value |
| --- | --- |
| Project name | `esaints-contact-mailer` |
| Production branch | `main` |
| Root directory | `/` (repository root) |
| Build command | `node --test tests/forms.test.mjs` (Node 22 or newer) |
| Deploy command | `npx wrangler deploy --config workers/forms-mailer/wrangler.jsonc` |
| Preview command / non-production branch command | `npx wrangler deploy --dry-run --config workers/forms-mailer/wrangler.jsonc` |

The preview command intentionally checks bundling without uploading or creating a public Worker preview. To test delivery, use an authorized **Pages** preview with the private deployed Worker bound as `FORMS_MAILER`. Do not enable public Worker routes, even for testing. The first Worker deployment uses the production branch, so wait for the approved merge or explicitly authorize a separate private test deployment from this branch. Deploying the Worker alone does not activate the live website forms. Keep the Pages production binding unset until testing is complete.

### Worker runtime configuration

| Name | Type | Value |
| --- | --- | --- |
| `FORMS_DESTINATION` | Secret | Your verified receiving mailbox (not a visitor-provided address) |
| `TURNSTILE_SECRET` | Secret | ES widget secret |
| `TURNSTILE_SITE_KEY` | Text | ES public widget site key |
| `FORMS_HOSTNAMES` | Text | Exact authorized Pages hostname(s), comma-separated |
| `EMAIL` | Send Email binding | Configured in Wrangler, sender `forms@esaints.org`; keep verified-destination restrictions |
| `FORMS_RATE_LIMITER` | Rate limiting binding | Configured in Wrangler, five attempts per IP per minute per Cloudflare location |

Use runtime settings, not Workers Builds environment variables. Do not put mailbox addresses or secrets in Git. Use the Cloudflare free tier with a verified destination. Do not change inbound MX or existing routing when enabling outbound sending. The preview and production Pages environments have separate service binding settings; configure preview first.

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

Run `node --test tests/forms.test.mjs` (Node 22+). Tests exercise the private Worker and Pages service-binding boundary, mock CAPTCHA and mail delivery, and verify that neither missing bindings nor forged requests send mail. No email is sent.
