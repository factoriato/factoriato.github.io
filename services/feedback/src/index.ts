// Factoriato feedback service: turns a message from factoriato.com/feedback/ into an issue in a private
// GitHub repository (FEEDBACK_REPO), so nobody has to write to a personal email address.
// Logs carry the app, the category and the outcome only, never the message or the sender's email.

export interface Env {
  FEEDBACK_REPO: string; // "owner/name" of the private repository that receives the issues
  GITHUB_TOKEN: string; // secret: fine-grained token with Issues read/write on FEEDBACK_REPO only
  RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export const APPS: Record<string, string> = { heft: "Heft", blipwave: "Blipwave", landfall: "Landfall", other: "Other" };
export const CATEGORIES: Record<string, string> = { feedback: "Feedback", feature: "Feature request", help: "Help" };

const MAX_BODY_BYTES = 16 * 1024;
export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 5000;
const EMAIL_MAX = 254;
const META_MAX = 64;
// A person needs longer than this to read the form and write a message; faster submissions are bots.
export const MIN_FILL_MS = 3000;
const ALLOWED_ORIGINS = new Set([
  "https://factoriato.com",
  "https://www.factoriato.com",
  "https://factoriato.github.io",
]);

export interface Feedback {
  app: string;
  category: string;
  message: string;
  email: string;
  version: string;
  os: string;
}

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
    return json(200, { ok: true });
  }
  if (path !== "/v1/feedback") return error(404, "not_found", "There is nothing at this address.");
  if (request.method !== "POST") return methodNotAllowed("POST");

  if (env.RATE_LIMITER) {
    const { success } = await env.RATE_LIMITER.limit({ key: clientIp(request) });
    if (!success) return error(429, "rate_limited", "Too many messages. Please wait a minute and try again.");
  }

  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return error(413, "body_too_large", "The message is too long.");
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

  // Bots: a filled hidden field or an instant submission gets a normal-looking answer and is dropped.
  const honeypot = typeof fields.website === "string" ? fields.website : "";
  const elapsed = typeof fields.elapsed === "number" ? fields.elapsed : 0;
  if (honeypot !== "" || elapsed < MIN_FILL_MS) {
    log("-", "-", "dropped_bot");
    return json(200, { ok: true });
  }

  const parsed = validate(fields);
  if ("error" in parsed) return error(400, parsed.error, parsed.message);
  const feedback = parsed.feedback;

  if (!env.GITHUB_TOKEN || !/^[\w.-]+\/[\w.-]+$/.test(env.FEEDBACK_REPO ?? "")) {
    log(feedback.app, feedback.category, "server_misconfigured");
    return error(500, "server_misconfigured", "Messages can't be received right now. Please try again later.");
  }

  const res = await fetch(`https://api.github.com/repos/${env.FEEDBACK_REPO}/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "factoriato-feedback",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(issueFor(feedback)),
  });
  if (!res.ok) {
    log(feedback.app, feedback.category, `github_${res.status}`);
    return error(502, "upstream_error", "Your message couldn't be sent. Please try again in a few minutes.");
  }
  log(feedback.app, feedback.category, "created");
  return json(200, { ok: true });
}

/** Requests come through factoriato.com's nginx, so CF-Connecting-IP is the server's address. nginx passes
 *  Traefik's X-Forwarded-For as X-Client-IP; Traefik appends the address it saw, so the last entry is the visitor. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("X-Client-IP")?.split(",").pop()?.trim();
  return forwarded || request.headers.get("CF-Connecting-IP") || "unknown";
}

export function validate(fields: Record<string, unknown>): { feedback: Feedback } | { error: string; message: string } {
  const str = (k: string) => (typeof fields[k] === "string" ? (fields[k] as string).trim() : "");
  const app = str("app").toLowerCase();
  const category = str("category").toLowerCase();
  const message = str("message").replace(/\r\n?/g, "\n");
  const email = str("email");
  if (!(app in APPS)) return { error: "invalid_app", message: "Choose the app your message is about." };
  if (!(category in CATEGORIES)) return { error: "invalid_category", message: "Choose what kind of message this is." };
  if (message.length < MESSAGE_MIN) return { error: "message_too_short", message: "Please write a little more." };
  if (message.length > MESSAGE_MAX) return { error: "message_too_long", message: `Please keep it under ${MESSAGE_MAX} characters.` };
  if (email !== "" && (email.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { error: "invalid_email", message: "That email address doesn't look right." };
  }
  if (category === "help" && email === "") {
    return { error: "email_required", message: "Leave your email so we can answer you." };
  }
  return { feedback: { app, category, message, email, version: meta(str("version")), os: meta(str("os")) } };
}

/** Version and OS come from the app's link: keep them short and plain. */
function meta(value: string): string {
  return value.replace(/[^\w .()+-]/g, "").slice(0, META_MAX).trim();
}

export function issueFor(f: Feedback): { title: string; body: string; labels: string[] } {
  const oneLine = f.message.replace(/\s+/g, " ");
  const summary = oneLine.length > 70 ? `${oneLine.slice(0, 69).trimEnd()}…` : oneLine;
  // The message goes in a code fence longer than any backtick run in it: no Markdown, links or @mentions.
  const longestRun = Math.max(0, ...(f.message.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  const rows = [
    `| | |`,
    `|---|---|`,
    `| App | ${APPS[f.app]}${f.version ? ` ${f.version}` : ""} |`,
    `| Category | ${CATEGORIES[f.category]} |`,
    `| OS | ${f.os || "not given"} |`,
    `| Reply to | ${f.email ? f.email.replace(/[|<>`]/g, "") : "no email left"} |`,
  ];
  return {
    title: `${APPS[f.app]} · ${CATEGORIES[f.category]}: ${summary}`,
    body: `${rows.join("\n")}\n\n${fence}text\n${f.message}\n${fence}\n`,
    labels: [f.app, f.category],
  };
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

function log(app: string, category: string, outcome: string): void {
  console.log(JSON.stringify({ app, category, outcome }));
}
