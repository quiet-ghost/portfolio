# portfolio

Astro portfolio site deployed to Cloudflare Workers.

Portfolio: [quietghost.dev](https://quietghost.dev)

## Local

```bash
bun run dev
bun run stage
```

## Checks

```bash
bun install
bunx playwright install chromium
bun run test
bun run check
bun run build
```

The API tests replace outgoing HTTP requests and the Chromium suite intercepts
verification and form submissions. The browser suite runs one worker and starts
a local server on port 4391. Run `bun run stage` to preview the built Worker.

## Contact email

Nightmail sends the private notification first. Replies go to the visitor.
If Nightmail accepts that message but rejects the confirmation, the form shows
a warning instead of inviting a duplicate submission.

Set `NIGHTMAIL_API_KEY` to a send-only key scoped to your verified domain.
Keep `CONTACT_TO_EMAIL` and the API and verification keys in Worker secrets.
Use a public `CONTACT_FROM_EMAIL` address that receives replies. The optional
`CONTACT_AUTO_REPLY_FROM_EMAIL` defaults to the sender.

For local email testing, copy `.dev.vars.example` to the ignored `.dev.vars`
and set all required bindings there. Keep local secrets out of the repository.
The in-memory rate limit is best effort per Worker instance.

## Deploy

Configure the Worker bindings listed in `.dev.vars.example` before deployment.
Check the public résumé for private contact details when replacing it.

```bash
bun run deploy
```
