# portfolio

Astro portfolio site deployed to Cloudflare Workers.

Portfolio: [quietghost.dev](https://quietghost.dev)

## Local

```bash
bun run dev
bun run stage
```

## Contact email

The contact form sends one owner notification and one visitor confirmation.
Use the same provider for both. Keep its API key and `CONTACT_TO_EMAIL` in server
secrets. The recipient has no public fallback.

- `CONTACT_EMAIL_PROVIDER=resend` (rollback only): set `RESEND_API_KEY`.
- `CONTACT_EMAIL_PROVIDER=nightmail` (default): verify the sending domain in Nightmail,
  then set `NIGHTMAIL_API_KEY` to a Send key scoped to that domain.

Set `CONTACT_FROM_EMAIL` to an address on the verified domain. Set
`CONTACT_AUTO_REPLY_FROM_EMAIL` to a public address that can receive replies,
or leave it empty to reuse `CONTACT_FROM_EMAIL`. Both addresses must be valid
senders for the selected provider. For example, to use `contact@quietghost.dev`,
verify `quietghost.dev` for sending and configure that alias in Proton Mail.
Keep the root MX records pointing to Proton. Nightmail inbound is optional.

For local Nightmail development, set `NIGHTMAIL_API_KEY` in the ignored `.env`.
For deployment, use a Worker secret scoped to sending on the verified domain.
Never deploy a workspace management key.

A successful response means the provider accepted the message. Check the
provider's delivery log when testing. Switching back to Resend also requires
restoring the Resend sender addresses and key.

## Deploy

Set the contact form bindings in `.dev.vars.example` before deployment.
Check the public résumé for private contact details when replacing it.

```bash
bun run deploy
```
