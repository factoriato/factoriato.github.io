# Factoriato license service

A small Cloudflare Worker that turns a paid Paddle transaction into a signed offline license for Factoriato's
desktop apps (Heft now, Blipwave later). The checkout success page calls it right after payment, and the
"Find my license" page calls it when a buyer has lost their license. The apps check licenses offline with a
built-in public key; the format is in [FORMAT.md](FORMAT.md).

This folder is not part of the website: GitHub Pages publishes only what `tools/build_site.sh` copies.

## Endpoints

All answers are JSON. Errors look like `{ "error": "<code>", "message": "<plain English>" }`. Browsers may call
it from `https://factoriato.com`, `https://www.factoriato.com`, `https://factoriato.github.io` and
`http://localhost:<any port>`. Request bodies over 2 KB are refused.

### `POST /v1/license`

Body: `{ "transaction_id": "txn_…" }`. Used by the checkout success page.

| Status | Body | When |
|---|---|---|
| 200 | `{ "product": "heft", "license": "FL1.…", "email": "buyer@example.com" }` | Completed transaction with a known price |
| 400 | `invalid_transaction_id` / `bad_request` | Not `txn_` + letters and digits, or not a JSON object |
| 402 | `not_paid` | Billed invoice or past due, not paid |
| 404 | `not_found` | Paddle doesn't know the transaction |
| 409 | `payment_processing`, plus `"retry_after": 3` and a `Retry-After` header | Paid but not yet completed (or still being created): wait and ask again |
| 410 | `refunded` | Fully refunded, charged back or canceled |
| 413 | `body_too_large` | Body over 2 KB |
| 422 | `not_a_license_product` | No item with a price from `PRICES` |
| 429 | `rate_limited` | Only if the optional rate limiter is turned on |
| 500 | `server_misconfigured` | A secret or variable is missing, or the signing key doesn't match `LICENSE_PUBLIC_X` |
| 502 | `paddle_unavailable` | Paddle answered with an error (including a wrong API key) |

The same transaction always gives the same license text, so asking again is safe.

Suggested success-page loop: on 409 wait `retry_after` seconds and try again, up to about 10 times; then show
"We're still confirming your payment. Your license will also be in your receipt email."

### `POST /v1/license/lookup`

Body: `{ "email": "...", "transaction_id": "txn_…" }`. Used by "Find my license". Same answers as above, but the
email must match the buyer's email in Paddle (ignoring case). A wrong email and an unknown transaction both
get the same `404 not_found` message, and a wrong email is checked before anything else, so the answer reveals
nothing about someone else's transaction. A bad email gives `400 invalid_email`.

### `GET /v1/health`

`{ "ok": true, "kid": "2026-1" }`.

## Local development

```sh
npm install
npm run typecheck
npm test          # mocks the Paddle API and signs with a throwaway key made at test time
npm run dev       # wrangler dev on http://localhost:8787
```

For `npm run dev`, create `.dev.vars` (gitignored) with a **sandbox** Paddle key and a test key pair, for example
the test key in FORMAT.md:

```
PADDLE_API_KEY=pdl_sdbx_apikey_…
LICENSE_SIGNING_KEY=xzVfNx26HOCzHsQayMW1_rxZ0D2Cj5g7P7y9bhpN0qg
LICENSE_PUBLIC_X=U43BU7T9aPNKa_CyDB4NvAsJI_zvOe9giNPHRU21hJg
```

Then `curl -X POST localhost:8787/v1/license -d '{"transaction_id":"txn_…"}'` with a completed sandbox transaction.

Logs contain only the transaction id and the outcome (`issued`, `processing_paid`, `revoked`, ...), never emails
or license text. With `[observability]` on, they show in the Cloudflare dashboard under the Worker's Logs.

## One-time setup (owner)

1. Create a free Cloudflare account at <https://dash.cloudflare.com/sign-up>. The free Workers plan is enough.
2. In a terminal, go to this folder and install: `cd services/license && npm install`.
3. Sign in: `npx wrangler login` (opens the browser; allow access).
4. Add the signing key: `npx wrangler secret put LICENSE_SIGNING_KEY`. When it asks for the value, paste the
   `d` value from the `private_jwk` in `~/.factoriato/license-signing-key.json` (only the text between the
   quotes after `"d":`, not the whole file). If the Worker doesn't exist yet, Wrangler offers to create it: say yes.
5. Make a Paddle API key: Paddle › Developer tools › Authentication › API keys › New API key. Give it read
   permission for **Transactions** and **Customers** (add **Adjustments** read too if Paddle lists it separately:
   the service asks Paddle to include a transaction's refunds). Use a sandbox key with the sandbox dashboard and a
   live key with the live one. Then: `npx wrangler secret put PADDLE_API_KEY` and paste it.
6. Choose the Paddle environment in `wrangler.toml`: `PADDLE_ENV = "sandbox"` while testing,
   `PADDLE_ENV = "production"` for real sales. Make sure `PRICES` holds the price id from the same environment
   (sandbox and live price ids differ), and that the API key from step 5 matches.
7. Deploy: `npx wrangler deploy`. The first time, Wrangler asks you to pick a workers.dev subdomain. The service
   is then at `https://factoriato-license.<your-subdomain>.workers.dev`. Check it:
   `curl https://factoriato-license.<your-subdomain>.workers.dev/v1/health` should print `{"ok":true,"kid":"2026-1"}`.
8. Point the website's checkout success page and "Find my license" page at that URL.

Later, for a nicer address like `https://license.factoriato.com`: once `factoriato.com` is on Cloudflare, add
`routes = [{ pattern = "license.factoriato.com", custom_domain = true }]` to `wrangler.toml` and deploy again.

Optional rate limiting: uncomment the `[[ratelimits]]` block in `wrangler.toml` and deploy. The service works the
same without it.

### Adding Blipwave (or another price)

Add the price id to `PRICES` in `wrangler.toml` and deploy:

```toml
PRICES = '{"pri_01ma9z71yfsspxz6mcw4ag51me":"heft","pri_…":"blipwave"}'
```

The product name must be `heft` or `blipwave` (the service refuses anything else with `server_misconfigured`, to
catch typos). A new product name needs a code change in `src/index.ts` (`PRODUCTS`) and in FORMAT.md.

### Switching from sandbox to live

Change `PADDLE_ENV` to `"production"` and `PRICES` to the live price ids in `wrangler.toml`, run
`npx wrangler secret put PADDLE_API_KEY` with the live key, and `npx wrangler deploy`.

## How the website reaches it

The live Worker runs at `https://factoriato-license.factoriato-license.workers.dev`, but the pages call
`https://factoriato.com/api/license/…`: the nginx in the factoriato.com container (Vultr server,
`/opt/projects/factoriato-website/default.conf`) forwards `/api/license/` to the Worker. Buyers then only connect
to factoriato.com, which keeps the license step working when Spanish ISPs block Cloudflare IP ranges during
LaLiga matches (seen on 2026-12-20: workers.dev unreachable from a Spanish home connection, fine from the server).
