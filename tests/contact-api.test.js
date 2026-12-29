import { afterEach, expect, test } from "bun:test";
import { POST } from "../src/pages/api/contact.ts";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const visitor = {
  name: "Alex & Co",
  email: "alex@example.com",
  message: "Could you review <this project>?",
  turnstileToken: "local",
};

function submit(fields, limit = "50") {
  const env = {
    NIGHTMAIL_API_KEY: "local",
    CONTACT_FROM_EMAIL: "hello@example.org",
    CONTACT_TO_EMAIL: "private@example.org",
    TURNSTILE_SECRET_KEY: "local",
    TURNSTILE_ALLOWED_HOSTNAMES: "example.org",
    CONTACT_RATE_LIMIT_MAX: limit,
  };
  const request = new Request("https://example.org/api/contact", {
    method: "POST",
    headers: { "cf-connecting-ip": limit === "1" ? "192.0.2.2" : "192.0.2.1" },
    body: JSON.stringify(fields),
  });
  return POST({ request, locals: { runtime: { env } } });
}

function captureMail({ action = "contact_form", rejectSend = 0 } = {}) {
  const mail = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      return Response.json({ success: true, action, hostname: "example.org" });
    }
    if (request.url !== "https://nightmail.dev/v1/emails/send") throw Error("Unexpected service");
    mail.push(await request.json());
    if (mail.length === rejectSend) return Response.json({}, { status: 502 });
    return Response.json({ id: "local", status: "queued" }, { status: 202 });
  };
  return mail;
}

test("contact validates input and preserves the retry header when throttled", async () => {
  const mail = captureMail();
  const invalid = await submit({ ...visitor, message: "short" }, "1");
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ success: false, error: expect.stringContaining("8") });
  const blocked = await submit(visitor, "1");
  expect(blocked.status).toBe(429);
  expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(mail).toHaveLength(0);
});

test("a verification token for a different action cannot send mail", async () => {
  const mail = captureMail({ action: "other" });
  expect((await submit(visitor)).status).toBe(400);
  expect(mail).toHaveLength(0);
});

test("only the owner gets the original message and the visitor reply address", async () => {
  const mail = captureMail();
  expect(await (await submit(visitor)).json()).toEqual({ success: true });
  expect(mail).toHaveLength(2);
  const [owner, confirmation] = mail;
  expect(owner.to).toEqual(["private@example.org"]);
  expect(owner.replyTo).toEqual([visitor.email]);
  expect(owner.html).toContain("&lt;this project&gt;");
  expect(owner.text).toContain(visitor.message);
  expect(confirmation.to).toEqual([visitor.email]);
  expect(confirmation.html).toContain("thanks.md");
  expect(JSON.stringify(confirmation)).not.toContain("private@example.org");
  expect(JSON.stringify(confirmation)).not.toContain("this project");
});

test("a rejected notification returns an error and never sends a confirmation", async () => {
  const mail = captureMail({ rejectSend: 1 });
  const result = await submit(visitor);
  expect(result.status).toBe(502);
  expect(await result.json()).toEqual({ success: false, error: "Unable to send message right now. Please try again shortly." });
  expect(mail).toHaveLength(1);
});

test("a failed confirmation still reports that the owner's message was accepted", async () => {
  const mail = captureMail({ rejectSend: 2 });
  const result = await submit(visitor);
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ success: true, warning: "auto-reply failed to send" });
  expect(mail).toHaveLength(2);
});
