// Factoriato license service: turns a completed Paddle transaction into a signed FL1 license.
// Logs carry the transaction id and the outcome only, never emails or license text.

import { importSigningKey, importVerifyKey, signLicense, verifyLicense, type LicensePayload } from "./license";
import { fetchTransaction, issuedDate, judge, paddleBaseUrl, type PaddleTransaction } from "./paddle";

export interface Env {
  PADDLE_ENV: string; // "sandbox" or "production"
  PRICES: string; // JSON map of Paddle price id to product, e.g. {"pri_…":"heft"}
  LICENSE_KID: string;
  LICENSE_PUBLIC_X: string;
  LICENSE_SIGNING_KEY: string; // secret: the private JWK's "d"
  PADDLE_API_KEY: string; // secret
  RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const MAX_BODY_BYTES = 2048;
const RETRY_AFTER_SECONDS = 3;
const ALLOWED_ORIGINS = new Set([
  "https://factoriato.com",
  "https://www.factoriato.com",
  "https://factoriato.github.io",
]);
const PRODUCTS = new Set(["heft", "blipwave"]);
const TXN_RE = /^txn_[a-z0-9]{1,60}$/;
const EMAIL_MAX = 254;
const NOT_FOUND_MESSAGE =
  "We couldn't find a purchase with that email and transaction ID. Check both against your receipt email.";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(request.headers.get("Origin"));
    try {
      return withHeaders(await route(request, env, cors !== null), cors);
    } catch (err) {
      console.error(JSON.stringify({ outcome: "exception", error: String(err instanceof Error ? err.name : err) }));
      return withHeaders(error(500, "server_error", "Something went wrong on our side. Please try again later."), cors);
    }
  },
};

async function route(request: Request, env: Env, originAllowed: boolean): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");

  if (request.method === "OPTIONS") {
    return originAllowed ? new Response(null, { status: 204 }) : error(403, "origin_not_allowed", "This origin is not allowed.");
  }
  if (path === "/v1/health") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return json(200, { ok: true, kid: env.LICENSE_KID });
  }
  if (path !== "/v1/license" && path !== "/v1/license/lookup") {
    return error(404, "not_found", "There is nothing at this address.");
  }
  if (request.method !== "POST") return methodNotAllowed("POST");

  if (env.RATE_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await env.RATE_LIMITER.limit({ key: ip });
    if (!success) return error(429, "rate_limited", "Too many requests. Please wait a minute and try again.");
  }

  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return error(413, "body_too_large", "The request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return error(400, "bad_request", "The request must be a JSON object.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return error(400, "bad_request", "The request must be a JSON object.");
  }
  const fields = body as Record<string, unknown>;
  const txn = typeof fields.transaction_id === "string" ? fields.transaction_id.trim().toLowerCase() : "";
  if (!TXN_RE.test(txn)) {
    return error(400, "invalid_transaction_id", "The transaction ID should look like txn_ followed by letters and numbers.");
  }

  let email: string | null = null;
  if (path === "/v1/license/lookup") {
    email = typeof fields.email === "string" ? fields.email.trim() : "";
    if (email.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+$/.test(email)) {
      return error(400, "invalid_email", "Please enter the email address you used at checkout.");
    }
  }

  return issue(env, txn, email);
}

async function issue(env: Env, txn: string, lookupEmail: string | null): Promise<Response> {
  const config = readConfig(env);
  if (!config) {
    log(txn, "misconfigured");
    return error(500, "server_misconfigured", "The license service is not set up correctly. Please contact support.");
  }

  const result = await fetchTransaction(paddleBaseUrl(env.PADDLE_ENV), env.PADDLE_API_KEY, txn);
  if (result.kind === "not_found") {
    log(txn, "not_found");
    return lookupEmail !== null
      ? error(404, "not_found", NOT_FOUND_MESSAGE)
      : error(404, "not_found", "We couldn't find that transaction.");
  }
  if (result.kind === "error") {
    log(txn, `paddle_error_${result.status}`);
    return error(502, "paddle_unavailable", "We couldn't reach the payment system. Please try again in a minute.");
  }
  const t = result.transaction;
  const customerEmail = t.customer?.email?.trim() ?? "";

  // The lookup answers "not found" for a wrong email before anything else, so it reveals nothing about the transaction.
  if (lookupEmail !== null && (!customerEmail || customerEmail.toLowerCase() !== lookupEmail.toLowerCase())) {
    log(txn, "email_mismatch");
    return error(404, "not_found", NOT_FOUND_MESSAGE);
  }

  const verdict = judge(t, config.prices);
  switch (verdict.kind) {
    case "processing":
      log(txn, `processing_${t.status}`);
      return json(
        409,
        {
          error: "payment_processing",
          message: "Your payment is still being processed. This usually takes a few seconds.",
          retry_after: RETRY_AFTER_SECONDS,
        },
        { "Retry-After": String(RETRY_AFTER_SECONDS) },
      );
    case "not_paid":
      log(txn, `not_paid_${t.status}`);
      return error(402, "not_paid", "This transaction hasn't been paid.");
    case "revoked":
      log(txn, "revoked");
      return error(410, "refunded", "This purchase was refunded or canceled, so it no longer has a license.");
    case "no_product":
      log(txn, "no_product");
      return error(422, "not_a_license_product", "This transaction isn't for a Factoriato app license.");
  }

  if (!customerEmail) {
    log(txn, "no_customer_email");
    return error(502, "paddle_unavailable", "The payment system didn't return the buyer's email. Please try again.");
  }

  const key = await signingKey(env);
  if (!key) {
    log(txn, "bad_signing_key");
    return error(500, "server_misconfigured", "The license service is not set up correctly. Please contact support.");
  }
  const license = await signLicense(payloadFor(t, verdict.product, customerEmail, env.LICENSE_KID), key);
  log(txn, "issued");
  return json(200, { product: verdict.product, license, email: customerEmail });
}

function payloadFor(t: PaddleTransaction, product: string, email: string, kid: string): LicensePayload {
  return { v: 1, kid, product, entitlement: "pro", email, txn: t.id, issued: issuedDate(t) };
}

function readConfig(env: Env): { prices: Record<string, string> } | null {
  if (!env.PADDLE_API_KEY || !env.LICENSE_SIGNING_KEY || !env.LICENSE_PUBLIC_X || !env.LICENSE_KID) return null;
  try {
    const prices = JSON.parse(env.PRICES ?? "{}");
    if (typeof prices !== "object" || prices === null || Array.isArray(prices)) return null;
    for (const product of Object.values(prices)) {
      if (typeof product !== "string" || !PRODUCTS.has(product)) return null;
    }
    return { prices: prices as Record<string, string> };
  } catch {
    return null;
  }
}

// Imported once per isolate; a key whose d does not match the configured public x is rejected.
let cachedKey: { source: string; key: CryptoKey | null } | null = null;

async function signingKey(env: Env): Promise<CryptoKey | null> {
  const source = `${env.LICENSE_SIGNING_KEY}|${env.LICENSE_PUBLIC_X}|${env.LICENSE_KID}`;
  if (cachedKey?.source === source) return cachedKey.key;
  let key: CryptoKey | null = null;
  try {
    const candidate = await importSigningKey(env.LICENSE_SIGNING_KEY, env.LICENSE_PUBLIC_X);
    const probe: LicensePayload = {
      v: 1, kid: env.LICENSE_KID, product: "heft", entitlement: "pro",
      email: "probe@factoriato.com", txn: "txn_probe", issued: "2026-01-01",
    };
    const verified = await verifyLicense(await signLicense(probe, candidate), await importVerifyKey(env.LICENSE_PUBLIC_X));
    key = verified ? candidate : null;
  } catch {
    key = null;
  }
  cachedKey = { source, key };
  return key;
}

async function readBody(request: Request, limit: number): Promise<string | null> {
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export function corsHeaders(origin: string | null): Record<string, string> | null {
  if (!origin) return null;
  if (!ALLOWED_ORIGINS.has(origin) && !/^http:\/\/localhost(:\d{1,5})?$/.test(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function withHeaders(response: Response, cors: Record<string, string> | null): Response {
  const res = new Response(response.body, response);
  res.headers.append("Vary", "Origin");
  if (cors) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
  return res;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function error(status: number, code: string, message: string): Response {
  return json(status, { error: code, message });
}

function methodNotAllowed(allow: string): Response {
  return json(405, { error: "method_not_allowed", message: `Use ${allow} for this address.` }, { Allow: allow });
}

function log(txn: string, outcome: string): void {
  console.log(JSON.stringify({ txn, outcome }));
}
