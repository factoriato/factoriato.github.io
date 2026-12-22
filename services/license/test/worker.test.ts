import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { base64urlDecode, importVerifyKey, verifyLicense } from "../src/license";
import type { PaddleTransaction } from "../src/paddle";

const HEFT_PRICE = "pri_01ma9z71yfsspxz6mcw4ag51me";
const TXN = "txn_01jtestcompleted0000000000";
const EMAIL = "Buyer@Example.com";

let env: Env;

beforeAll(async () => {
  // Throwaway key pair, made fresh for every run.
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  env = {
    PADDLE_ENV: "sandbox",
    PRICES: JSON.stringify({ [HEFT_PRICE]: "heft" }),
    LICENSE_KID: "2026-1",
    LICENSE_PUBLIC_X: jwk.x!,
    LICENSE_SIGNING_KEY: jwk.d!,
    PADDLE_API_KEY: "test_paddle_key",
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function transaction(overrides: Partial<PaddleTransaction> = {}): PaddleTransaction {
  return {
    id: TXN,
    status: "completed",
    created_at: "2026-12-19T23:58:00.000000Z",
    billed_at: "2026-12-20T00:01:02.123456Z",
    items: [{ price: { id: HEFT_PRICE } }],
    details: { totals: { grand_total: "1900" } },
    adjustments: [],
    adjustments_totals: { total: "0" },
    customer: { email: EMAIL },
    ...overrides,
  };
}

// Mocks the Paddle API; returns the fetch spy.
function paddle(t: PaddleTransaction | null, status = 200) {
  const spy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    t === null
      ? new Response(JSON.stringify({ error: { code: "entity_not_found" } }), { status: status === 200 ? 404 : status })
      : new Response(JSON.stringify({ data: t, meta: {} }), { status }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return worker.fetch(
    new Request(`https://license.test${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
  );
}

describe("POST /v1/license", () => {
  it("issues a license that verifies with the public key", async () => {
    const spy = paddle(transaction());
    const res = await post("/v1/license", { transaction_id: TXN });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { product: string; license: string; email: string };
    expect(body.product).toBe("heft");
    expect(body.email).toBe(EMAIL);

    const payload = await verifyLicense(body.license, await importVerifyKey(env.LICENSE_PUBLIC_X));
    expect(payload).not.toBeNull();
    // Exact bytes and key order of the contract.
    const json = new TextDecoder().decode(base64urlDecode(body.license.split(".")[1]));
    expect(json).toBe(
      `{"v":1,"kid":"2026-1","product":"heft","entitlement":"pro","email":"${EMAIL}","txn":"${TXN}","issued":"2026-12-20"}`,
    );
    expect(body.license).toMatch(/^FL1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/);

    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe(
      `https://sandbox-api.paddle.com/transactions/${TXN}?include=customer,adjustments,adjustments_totals`,
    );
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer test_paddle_key");
  });

  it("returns the same license every time", async () => {
    paddle(transaction());
    const a = (await (await post("/v1/license", { transaction_id: TXN })).json()) as { license: string };
    const b = (await (await post("/v1/license", { transaction_id: TXN })).json()) as { license: string };
    expect(a.license).toBe(b.license);
  });

  it("rejects a license whose payload was edited", async () => {
    paddle(transaction());
    const { license } = (await (await post("/v1/license", { transaction_id: TXN })).json()) as { license: string };
    const [prefix, , sig] = license.split(".");
    const forged = btoa(`{"v":1,"kid":"2026-1","product":"blipwave","entitlement":"pro","email":"x@y.z","txn":"${TXN}","issued":"2026-12-20"}`)
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(await verifyLicense(`${prefix}.${forged}.${sig}`, await importVerifyKey(env.LICENSE_PUBLIC_X))).toBeNull();
  });

  it("uses created_at when the transaction has no billed date", async () => {
    paddle(transaction({ billed_at: null }));
    const { license } = (await (await post("/v1/license", { transaction_id: TXN })).json()) as { license: string };
    expect(new TextDecoder().decode(base64urlDecode(license.split(".")[1]))).toContain(`"issued":"2026-12-19"`);
  });

  it("uses the production API when PADDLE_ENV is production", async () => {
    const spy = paddle(transaction());
    await worker.fetch(
      new Request("https://license.test/v1/license", { method: "POST", body: JSON.stringify({ transaction_id: TXN }) }),
      { ...env, PADDLE_ENV: "production" },
    );
    expect(String(spy.mock.calls[0][0])).toMatch(/^https:\/\/api\.paddle\.com\/transactions\//);
  });

  it("answers 409 with retry_after while the payment is paid but not completed", async () => {
    paddle(transaction({ status: "paid" }));
    const res = await post("/v1/license", { transaction_id: TXN });
    expect(res.status).toBe(409);
    expect(res.headers.get("Retry-After")).toBe("3");
    expect(await res.json()).toMatchObject({ error: "payment_processing", retry_after: 3 });
  });

  it("answers 409 for a transaction that is still ready", async () => {
    paddle(transaction({ status: "ready", billed_at: null }));
    expect((await post("/v1/license", { transaction_id: TXN })).status).toBe(409);
  });

  it("answers 402 for a billed invoice that is not paid", async () => {
    paddle(transaction({ status: "billed" }));
    const res = await post("/v1/license", { transaction_id: TXN });
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ error: "not_paid" });
  });

  it("answers 410 for a full refund", async () => {
    paddle(transaction({ adjustments: [{ action: "refund", status: "approved", type: "full" }], adjustments_totals: { total: "1900" } }));
    const res = await post("/v1/license", { transaction_id: TXN });
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ error: "refunded" });
  });

  it("answers 410 when adjustments add up to the whole amount", async () => {
    paddle(transaction({ adjustments: [], adjustments_totals: { total: "1900" } }));
    expect((await post("/v1/license", { transaction_id: TXN })).status).toBe(410);
  });

  it("answers 410 for an unreversed chargeback and 200 once reversed", async () => {
    paddle(transaction({ adjustments: [{ action: "chargeback", status: "approved", type: "full" }] }));
    expect((await post("/v1/license", { transaction_id: TXN })).status).toBe(410);
    paddle(
      transaction({
        adjustments: [
          { action: "chargeback", status: "approved", type: "full" },
          { action: "chargeback_reverse", status: "approved", type: "full" },
        ],
      }),
    );
    expect((await post("/v1/license", { transaction_id: TXN })).status).toBe(200);
  });

  it("keeps the license for partial or pending refunds", async () => {
    paddle(
      transaction({
        adjustments: [
          { action: "refund", status: "approved", type: "partial" },
          { action: "refund", status: "pending_approval", type: "full" },
        ],
        adjustments_totals: { total: "500" },
      }),
    );
    expect((await post("/v1/license", { transaction_id: TXN })).status).toBe(200);
  });

  it("answers 410 for a canceled transaction", async () => {
    paddle(transaction({ status: "canceled" }));
    expect((await post("/v1/license", { transaction_id: TXN })).status).toBe(410);
  });

  it("answers 422 when no item has a known price", async () => {
    paddle(transaction({ items: [{ price: { id: "pri_somethingelse" } }] }));
    const res = await post("/v1/license", { transaction_id: TXN });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: "not_a_license_product" });
  });

  it("answers 404 when Paddle doesn't know the transaction", async () => {
    paddle(null);
    const res = await post("/v1/license", { transaction_id: TXN });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "not_found" });
  });

  it("answers 404 when Paddle rejects the id as invalid (a mistyped order id)", async () => {
    paddle(transaction(), 400);
    const res = await post("/v1/license", { transaction_id: TXN });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "not_found" });
  });

  it("answers 502 when Paddle fails", async () => {
    paddle(transaction(), 500);
    expect((await post("/v1/license", { transaction_id: TXN })).status).toBe(502);
  });

  it("validates the transaction id before calling Paddle", async () => {
    const spy = paddle(transaction());
    for (const bad of [{}, { transaction_id: 42 }, { transaction_id: "ctm_123" }, { transaction_id: "txn_../../x" }, { transaction_id: `txn_${"a".repeat(80)}` }]) {
      const res = await post("/v1/license", bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_transaction_id" });
    }
    expect((await post("/v1/license", "not json")).status).toBe(400);
    expect((await post("/v1/license", "[1]")).status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects bodies over 2 KB", async () => {
    const spy = paddle(transaction());
    const res = await post("/v1/license", { transaction_id: TXN, pad: "x".repeat(2100) });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: "body_too_large" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects bodies over 2 KB even without a Content-Length", async () => {
    paddle(transaction());
    const big = new TextEncoder().encode(JSON.stringify({ transaction_id: TXN, pad: "x".repeat(3000) }));
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < big.length; i += 512) c.enqueue(big.slice(i, i + 512));
        c.close();
      },
    });
    const req = new Request("https://license.test/v1/license", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect((await worker.fetch(req, env)).status).toBe(413);
  });

  it("answers 500 when the signing key doesn't match the public key", async () => {
    paddle(transaction());
    const other = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", other.privateKey)) as JsonWebKey;
    const res = await worker.fetch(
      new Request("https://license.test/v1/license", { method: "POST", body: JSON.stringify({ transaction_id: TXN }) }),
      { ...env, LICENSE_SIGNING_KEY: jwk.d! },
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: "server_misconfigured" });
  });

  it("never logs the email or the license", async () => {
    paddle(transaction());
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => void logs.push(args.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...args) => void logs.push(args.join(" ")));
    const { license } = (await (await post("/v1/license", { transaction_id: TXN })).json()) as { license: string };
    expect(logs.join("\n")).toContain(TXN);
    expect(logs.join("\n").toLowerCase()).not.toContain(EMAIL.toLowerCase());
    expect(logs.join("\n")).not.toContain(license.split(".")[1]);
  });
});

describe("POST /v1/license/lookup", () => {
  it("issues the license when the email matches, ignoring case", async () => {
    paddle(transaction());
    const res = await post("/v1/license/lookup", { email: " buyer@EXAMPLE.com ", transaction_id: TXN });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ product: "heft", email: EMAIL });
  });

  it("answers the same 404 for a wrong email and an unknown transaction", async () => {
    paddle(transaction());
    const mismatch = await post("/v1/license/lookup", { email: "someone@else.com", transaction_id: TXN });
    paddle(null);
    const missing = await post("/v1/license/lookup", { email: "buyer@example.com", transaction_id: TXN });
    expect(mismatch.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await mismatch.json()).toEqual(await missing.json());
  });

  it("answers 404 (not 410) for a refunded transaction with the wrong email", async () => {
    paddle(transaction({ status: "canceled" }));
    expect((await post("/v1/license/lookup", { email: "someone@else.com", transaction_id: TXN })).status).toBe(404);
  });

  it("validates the email", async () => {
    const spy = paddle(transaction());
    for (const email of [undefined, "", "no-at-sign", `${"a".repeat(250)}@b.co`]) {
      const res = await post("/v1/license/lookup", { email, transaction_id: TXN });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_email" });
    }
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("GET /v1/health and routing", () => {
  it("reports the key id", async () => {
    const res = await worker.fetch(new Request("https://license.test/v1/health"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, kid: "2026-1" });
  });

  it("answers 404 for unknown paths and 405 for wrong methods", async () => {
    expect((await worker.fetch(new Request("https://license.test/"), env)).status).toBe(404);
    const res = await worker.fetch(new Request("https://license.test/v1/license"), env);
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });

  it("uses the rate limiter when bound", async () => {
    const spy = paddle(transaction());
    const limited = { ...env, RATE_LIMITER: { limit: async () => ({ success: false }) } };
    const res = await worker.fetch(
      new Request("https://license.test/v1/license", { method: "POST", body: JSON.stringify({ transaction_id: TXN }) }),
      limited,
    );
    expect(res.status).toBe(429);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("CORS", () => {
  const preflight = (origin: string) =>
    worker.fetch(
      new Request("https://license.test/v1/license", {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
      }),
      env,
    );

  it.each(["https://factoriato.com", "https://www.factoriato.com", "https://factoriato.github.io", "http://localhost:8000", "http://localhost"])(
    "allows %s",
    async (origin) => {
      const res = await preflight(origin);
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
      expect(res.headers.get("Access-Control-Allow-Headers")?.toLowerCase()).toContain("content-type");
    },
  );

  it.each(["https://evil.example", "http://factoriato.com", "https://factoriato.com.evil.example", "http://localhost.evil.example", "https://localhost:8000"])(
    "refuses %s",
    async (origin) => {
      const res = await preflight(origin);
      expect(res.status).toBe(403);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    },
  );

  it("adds the CORS headers to real responses, including errors", async () => {
    paddle(transaction({ status: "paid" }));
    const res = await post("/v1/license", { transaction_id: TXN }, { Origin: "https://factoriato.com" });
    expect(res.status).toBe(409);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://factoriato.com");
    expect(res.headers.get("Vary")).toContain("Origin");
  });
});
