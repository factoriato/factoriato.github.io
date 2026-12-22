// The parts of a Paddle Billing transaction this service reads, and how they decide the answer.
// https://developer.paddle.com/api-reference/transactions/get-transaction

export interface PaddleAdjustment {
  action: string; // refund, chargeback, chargeback_reverse, credit, ...
  status: string; // pending_approval, approved, rejected, reversed
  type?: string; // full or partial
}

export interface PaddleTransaction {
  id: string;
  status: string; // draft, ready, billed, paid, completed, canceled, past_due
  created_at: string;
  billed_at?: string | null;
  items?: { price?: { id?: string } | null; price_id?: string }[];
  details?: { totals?: { grand_total?: string } } | null;
  adjustments?: PaddleAdjustment[] | null;
  adjustments_totals?: { total?: string } | null;
  customer?: { email?: string } | null;
}

export type FetchResult =
  | { kind: "ok"; transaction: PaddleTransaction }
  | { kind: "not_found" }
  | { kind: "error"; status: number };

export function paddleBaseUrl(env: string | undefined): string {
  return env === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
}

export async function fetchTransaction(baseUrl: string, apiKey: string, id: string): Promise<FetchResult> {
  const url = `${baseUrl}/transactions/${encodeURIComponent(id)}?include=customer,adjustments,adjustments_totals`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  // 400: Paddle rejects ids that are well-formed for us but not a valid Paddle id (e.g. a mistyped letter).
  if (res.status === 404 || res.status === 400) return { kind: "not_found" };
  if (!res.ok) return { kind: "error", status: res.status };
  const body = (await res.json()) as { data?: PaddleTransaction };
  if (!body?.data?.id) return { kind: "error", status: 502 };
  return { kind: "ok", transaction: body.data };
}

export type Verdict =
  | { kind: "licensed"; product: string }
  | { kind: "processing" } // paid but not yet completed, or still being created
  | { kind: "not_paid" }
  | { kind: "revoked" }
  | { kind: "no_product" };

const PROCESSING = new Set(["draft", "ready", "paid"]);

export function judge(t: PaddleTransaction, prices: Record<string, string>): Verdict {
  if (t.status === "canceled" || isRefunded(t)) return { kind: "revoked" };
  if (PROCESSING.has(t.status)) return { kind: "processing" };
  if (t.status !== "completed") return { kind: "not_paid" };
  for (const item of t.items ?? []) {
    const priceId = item.price?.id ?? item.price_id;
    if (priceId && Object.hasOwn(prices, priceId)) return { kind: "licensed", product: prices[priceId] };
  }
  return { kind: "no_product" };
}

// A transaction is refunded when an approved full refund or chargeback exists (and the chargeback was not
// reversed), or when the approved adjustments add up to the whole amount. Partial refunds keep the license.
export function isRefunded(t: PaddleTransaction): boolean {
  const approved = (t.adjustments ?? []).filter((a) => a.status === "approved");
  const chargebackReversed = approved.some((a) => a.action === "chargeback_reverse");
  for (const a of approved) {
    if (a.type !== "full") continue;
    if (a.action === "refund") return true;
    if (a.action === "chargeback" && !chargebackReversed) return true;
  }
  const grand = toBigInt(t.details?.totals?.grand_total);
  const adjusted = toBigInt(t.adjustments_totals?.total);
  return grand !== null && adjusted !== null && grand > 0n && adjusted >= grand;
}

function toBigInt(value: string | undefined): bigint | null {
  if (typeof value !== "string" || !/^-?\d+$/.test(value)) return null;
  return BigInt(value);
}

export function issuedDate(t: PaddleTransaction): string {
  return new Date(t.billed_at || t.created_at).toISOString().slice(0, 10);
}
