import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { issueFor, MIN_FILL_MS, validate, type Env } from "../src/index";

const env: Env = { FEEDBACK_REPO: "factoriato/feedback", GITHUB_TOKEN: "test_token" };

const VALID = {
  app: "heft",
  category: "feature",
  message: "Please add a way to compare two scans side by side.",
  email: "",
  version: "0.1.2",
  os: "macOS 15.3",
  website: "",
  elapsed: 20_000,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Mocks the GitHub API; returns the fetch spy.
function github(status = 201) {
  const spy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify({ number: 1 }), { status }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

function post(body: unknown, headers: Record<string, string> = {}, e: Env = env) {
  return worker.fetch(
    new Request("https://feedback.test/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    e,
  );
}

describe("POST /v1/feedback", () => {
  it("creates an issue with app and category labels", async () => {
    const spy = github();
    const res = await post(VALID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(spy).toHaveBeenCalledOnce();
    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe("https://api.github.com/repos/factoriato/feedback/issues");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer test_token");
    const issue = JSON.parse(String(init!.body));
    expect(issue.labels).toEqual(["heft", "feature"]);
    expect(issue.title).toBe("Heft · Feature request: Please add a way to compare two scans side by side.");
    expect(issue.body).toContain("| App | Heft 0.1.2 |");
    expect(issue.body).toContain("| OS | macOS 15.3 |");
  });

  it("drops bots without telling them", async () => {
    const spy = github();
    expect((await post({ ...VALID, website: "http://spam.example" })).status).toBe(200);
    expect((await post({ ...VALID, elapsed: MIN_FILL_MS - 1 })).status).toBe(200);
    expect((await post({ ...VALID, elapsed: undefined })).status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });

  it("asks for an email on help requests", async () => {
    const spy = github();
    const res = await post({ ...VALID, category: "help" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("email_required");
    expect((await post({ ...VALID, category: "help", email: "a@b.co" })).status).toBe(200);
    expect(spy).toHaveBeenCalledOnce();
  });

  it("rejects bad input", async () => {
    github();
    for (const [patch, code] of [
      [{ app: "photoshop" }, "invalid_app"],
      [{ category: "rant" }, "invalid_category"],
      [{ message: "hi" }, "message_too_short"],
      [{ message: "x".repeat(5001) }, "message_too_long"],
      [{ email: "not an email" }, "invalid_email"],
    ] as const) {
      const res = await post({ ...VALID, ...patch });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(code);
    }
    expect((await post("[1]")).status).toBe(400);
    expect((await post("{")).status).toBe(400);
  });

  it("refuses oversized bodies", async () => {
    github();
    expect((await post({ ...VALID, padding: "x".repeat(20_000) })).status).toBe(413);
  });

  it("reports GitHub failures and missing configuration", async () => {
    github(403);
    expect((await post(VALID)).status).toBe(502);
    github();
    expect((await post(VALID, {}, { ...env, GITHUB_TOKEN: "" })).status).toBe(500);
    expect((await post(VALID, {}, { ...env, FEEDBACK_REPO: "nope" })).status).toBe(500);
  });

  it("honours the rate limiter", async () => {
    const spy = github();
    const limited: Env = { ...env, RATE_LIMITER: { limit: async () => ({ success: false }) } };
    expect((await post(VALID, {}, limited)).status).toBe(429);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rate-limits by the visitor's address, not the proxy's", async () => {
    github();
    const keys: string[] = [];
    const recording: Env = { ...env, RATE_LIMITER: { limit: async ({ key }) => (keys.push(key), { success: true }) } };
    await post(VALID, { "CF-Connecting-IP": "78.141.193.83", "X-Client-IP": "6.6.6.6, 203.0.113.7" }, recording);
    await post(VALID, { "CF-Connecting-IP": "198.51.100.2" }, recording);
    expect(keys).toEqual(["203.0.113.7", "198.51.100.2"]);
  });
});

describe("routing and CORS", () => {
  it("answers health, 404 and wrong methods", async () => {
    expect((await worker.fetch(new Request("https://feedback.test/v1/health"), env)).status).toBe(200);
    expect((await worker.fetch(new Request("https://feedback.test/nope"), env)).status).toBe(404);
    expect((await worker.fetch(new Request("https://feedback.test/v1/feedback"), env)).status).toBe(405);
  });

  it("allows factoriato.com and localhost only", async () => {
    const preflight = (origin: string) =>
      worker.fetch(new Request("https://feedback.test/v1/feedback", { method: "OPTIONS", headers: { Origin: origin } }), env);
    const ok = await preflight("https://factoriato.com");
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://factoriato.com");
    expect((await preflight("http://localhost:8000")).status).toBe(204);
    expect((await preflight("https://evil.example")).status).toBe(403);
  });
});

describe("issueFor", () => {
  it("fences the message so Markdown, links and mentions stay inert", () => {
    const parsed = validate({ ...VALID, message: "Hey @someone ```` look [here](http://x.y)" });
    if (!("feedback" in parsed)) throw new Error("expected valid");
    const { body } = issueFor(parsed.feedback);
    expect(body).toContain("`````text\nHey @someone ```` look [here](http://x.y)\n`````");
  });

  it("shortens long titles and keeps metadata plain", () => {
    const parsed = validate({ ...VALID, message: "word ".repeat(40), os: "macOS | <b>15</b>", version: "1.0`" });
    if (!("feedback" in parsed)) throw new Error("expected valid");
    const issue = issueFor(parsed.feedback);
    expect(issue.title.length).toBeLessThanOrEqual("Heft · Feature request: ".length + 70);
    expect(issue.title.endsWith("…")).toBe(true);
    expect(issue.body).toContain("| OS | macOS  b15b |");
    expect(issue.body).toContain("| App | Heft 1.0 |");
  });
});
