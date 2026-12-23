import { sendEmail } from "@nightmail/sdk";
import { createClient } from "@nightmail/sdk/client";
import type { APIRoute } from "astro";

export const prerender = false;

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const TURNSTILE_VERIFY_ENDPOINT =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_ACTION = "contact_form";
const DEFAULT_RATE_LIMIT_MAX = 6;
const DEFAULT_RATE_LIMIT_WINDOW_SECONDS = 600;

type RateLimitState = {
  count: number;
  resetAt: number;
};

const requestRateLimitStore = new Map<string, RateLimitState>();

type RuntimeEnv = {
  CONTACT_EMAIL_PROVIDER?: string;
  NIGHTMAIL_API_KEY?: string;
  RESEND_API_KEY?: string;
  CONTACT_FROM_EMAIL?: string;
  CONTACT_TO_EMAIL?: string;
  CONTACT_AUTO_REPLY_FROM_EMAIL?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_ALLOWED_HOSTNAMES?: string;
  CONTACT_RATE_LIMIT_MAX?: string;
  CONTACT_RATE_LIMIT_WINDOW_SECONDS?: string;
};

type TurnstileVerifyResponse = {
  success: boolean;
  action?: string;
  hostname?: string;
  "error-codes"?: string[];
};

const asString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const isValidEmail = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const normalizeMessage = (value: string): string =>
  value.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();

const parsePositiveInt = (
  value: string,
  fallback: number,
  maxValue: number,
): number => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, maxValue);
};

const parseHostnames = (raw: string): string[] =>
  raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

const getRuntimeEnv = (context: Parameters<APIRoute>[0]): RuntimeEnv => {
  const runtime = (context.locals as { runtime?: { env?: RuntimeEnv } }).runtime;
  return runtime?.env ?? {};
};

const buildRateLimitKey = (request: Request): string => {
  const forwardedIp = asString(request.headers.get("x-forwarded-for"))
    .split(",")[0]
    ?.trim();

  const ip =
    asString(request.headers.get("cf-connecting-ip")) ||
    asString(forwardedIp) ||
    "unknown";

  return `contact:${ip.toLowerCase()}`;
};

const consumeRateLimit = ({
  key,
  maxRequests,
  windowSeconds,
}: {
  key: string;
  maxRequests: number;
  windowSeconds: number;
}): { allowed: boolean; retryAfterSeconds: number } => {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const current = requestRateLimitStore.get(key);

  if (!current || now >= current.resetAt) {
    requestRateLimitStore.set(key, {
      count: 1,
      resetAt: now + windowMs,
    });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (current.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  current.count += 1;
  requestRateLimitStore.set(key, current);

  if (requestRateLimitStore.size > 1000) {
    for (const [entryKey, entry] of requestRateLimitStore.entries()) {
      if (now >= entry.resetAt) requestRateLimitStore.delete(entryKey);
    }
  }

  return { allowed: true, retryAfterSeconds: 0 };
};

const turnstileErrorMessage = (codes: string[]): string => {
  if (codes.includes("timeout-or-duplicate")) {
    return "Verification expired. Please retry the challenge.";
  }
  if (codes.includes("invalid-input-response")) {
    return "Verification token is invalid. Please retry.";
  }
  if (codes.includes("missing-input-response")) {
    return "Please complete the verification challenge.";
  }
  if (codes.includes("invalid-input-secret")) {
    return "Verification is misconfigured (invalid secret key).";
  }
  if (codes.includes("missing-input-secret")) {
    return "Verification is misconfigured (missing secret key).";
  }
  if (codes.includes("bad-request")) {
    return "Verification request was invalid. Please retry.";
  }
  if (codes.includes("internal-error")) {
    return "Verification service error. Please retry shortly.";
  }
  return "Verification failed. Please retry.";
};

const verifyTurnstileToken = async ({
  secret,
  token,
  remoteIp,
  allowedHostnames,
}: {
  secret: string;
  token: string;
  remoteIp: string;
  allowedHostnames: string[];
}): Promise<{ ok: boolean; error?: string }> => {
  const payload = new URLSearchParams();
  payload.set("secret", secret);
  payload.set("response", token);
  if (remoteIp) payload.set("remoteip", remoteIp);

  try {
    const response = await fetch(TURNSTILE_VERIFY_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
      },
      body: payload.toString(),
    });

    if (!response.ok) {
      return {
        ok: false,
        error: "Verification service unavailable. Try again in a moment.",
      };
    }

    const result = (await response.json()) as TurnstileVerifyResponse;
    if (!result.success) {
      const codes = Array.isArray(result["error-codes"])
        ? result["error-codes"]
        : [];
      return {
        ok: false,
        error: turnstileErrorMessage(codes),
      };
    }

    if (result.action && result.action !== TURNSTILE_ACTION) {
      return {
        ok: false,
        error: "Verification action mismatch. Please retry.",
      };
    }

    if (allowedHostnames.length > 0) {
      const hostname = asString(result.hostname).toLowerCase();
      if (!hostname || !allowedHostnames.includes(hostname)) {
        return {
          ok: false,
          error: "Verification hostname mismatch.",
        };
      }
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "Verification check failed. Please retry.",
    };
  }
};

type ContactMailer = {
  provider: "nightmail" | "resend";
  apiKey: string;
};

type ContactEmail = {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
};

const getContactMailer = (env: RuntimeEnv): ContactMailer | undefined => {
  const provider =
    asString(env.CONTACT_EMAIL_PROVIDER) ||
    asString(import.meta.env.CONTACT_EMAIL_PROVIDER) ||
    "nightmail";
  if (provider !== "resend" && provider !== "nightmail") return;

  const apiKey = provider === "nightmail"
    ? asString(env.NIGHTMAIL_API_KEY) || (import.meta.env.DEV ? asString(import.meta.env.NIGHTMAIL_API_KEY) : "")
    : asString(env.RESEND_API_KEY) || asString(import.meta.env.RESEND_API_KEY);
  if (apiKey) return { provider, apiKey };
};

const sendContactEmail = async (
  { provider, apiKey }: ContactMailer,
  { replyTo, ...message }: ContactEmail,
): Promise<void> => {
  if (provider === "nightmail") {
    const client = createClient({
      baseUrl: "https://nightmail.dev",
      auth: (scheme) => scheme.scheme === "bearer" ? apiKey : undefined,
    });
    const result = await sendEmail({
      client,
      body: {
        ...message,
        kind: "transactional",
        tracking: false,
        ...(replyTo ? { replyTo: [replyTo] } : {}),
      },
    });
    if (result.error || result.response?.status !== 202) {
      throw new Error(`Nightmail rejected the contact email (HTTP ${result.response?.status ?? "unavailable"})`);
    }
    return;
  }

  const response = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...message, reply_to: replyTo }),
  });

  // Never retry through the other provider: a queued send could be duplicated.
  if (!response.ok) {
    throw new Error(`${provider} rejected the contact email (HTTP ${response.status})`);
  }
};

// Allow long unbroken text to wrap in mail clients that ignore overflow-wrap.
// Only the displayed HTML gets soft breaks; addresses, links and plain text stay intact.
const emailText = (value: string) =>
  escapeHtml(value.replace(/(\S{20})(?=\S)/gu, "$1\u200b"));

const editorEmailHtml = (
  filename: "inbox.md" | "thanks.md",
  subject: string,
  preview: string,
  lines: readonly string[],
): string => {
  const mono = "'Cascadia Mono',Consolas,'Liberation Mono',Menlo,monospace";
  const buffer = lines.map((line, index) => `
    <tr>
      <td aria-hidden="true" valign="top" width="34" align="right"
          style="width:34px;color:#a5a0bc;font-family:${mono};font-size:14px;line-height:24px">${index + 1}</td>
      <td valign="top" style="padding:0 16px;color:#e0def4;font-family:${mono};font-size:15px;line-height:24px">${line || "&nbsp;"}</td>
    </tr>`).join("");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(subject)}</title>
  </head>
  <body bgcolor="#232136" style="margin:0">
    <div style="display:none;mso-hide:all">${escapeHtml(preview)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#232136">
      <tr><td align="center" style="padding:16px 0">
        <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
          <tr><td bgcolor="#2a273f">
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding:5px 16px;color:#e0def4;font:14px/20px ${mono}">nvim</td>
                <td bgcolor="#c4a7e7" style="padding:5px 16px;color:#232136;font:bold 14px/20px ${mono}">${filename}</td>
              </tr>
            </table>
          </td></tr>
          <tr><td style="padding:18px 0 26px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              ${buffer}
            </table>
          </td></tr>
          <tr><td bgcolor="#2a273f" style="border-left:5px solid #eb6f92;border-right:5px solid #eb6f92;padding:4px 10px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" aria-hidden="true">
              <tr>
                <td style="color:#c4a7e7;font:13px/20px ${mono}">◆ ${filename}</td>
                <td align="right" style="color:#e0def4;font:13px/20px ${mono}">100% &nbsp; <span style="color:#c4a7e7">markdown</span></td>
              </tr>
            </table>
          </td></tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td></tr>
    </table>
  </body>
</html>`;
};

const ownerNotification = (name: string, email: string, message: string) => {
  const sender = name.replace(/\s+/g, " ");
  const subject = `Portfolio: ${sender}`;
  const mailto = encodeURIComponent(email).replace("%40", "@");
  const lines = [
    `<span style="color:#9ccfd8">From</span> &nbsp;<strong style="color:#f6c177">${emailText(sender)}</strong>`,
    `<span style="color:#9ccfd8">Email</span> <a style="color:#c4a7e7" href="mailto:${mailto}">${emailText(email)}</a>`,
    "",
    emailText(message).replaceAll("\n", "<br>"),
  ];

  return {
    subject,
    replyTo: email,
    text: `From: ${sender} <${email}>\n\n${message}`,
    html: editorEmailHtml("inbox.md", subject, message.slice(0, 120), lines),
  };
};

// Keep the original message in the owner notification. The visitor may have
// entered someone else's address.
const confirmationEmail = (name: string) => {
  const subject = "Thanks for reaching out";
  const reply = "Thanks for getting in touch. I’ll read your message and get back to you at this address as soon as I can.";
  const lines = [
    '<span style="color:#9ccfd8">✓</span> <strong style="color:#f6c177">Message received</strong>',
    "",
    `Hi <span style="color:#c4a7e7">${emailText(name)}</span>,`,
    "",
    reply,
    "",
    '<span style="color:#9ccfd8">Kevin Sclafani</span>',
    '<a href="https://quietghost.dev/" style="color:#c4a7e7">quietghost.dev ↗</a>',
  ];
  return {
    subject,
    text: `Hi ${name},\n\n${reply}\n\nKevin Sclafani\nhttps://quietghost.dev`,
    html: editorEmailHtml("thanks.md", subject, "I got your message through quietghost.dev.", lines),
  };
};

export const POST: APIRoute = async (context) => {
  const runtimeEnv = getRuntimeEnv(context);

  const mailer = getContactMailer(runtimeEnv);
  const fromEmail =
    asString(runtimeEnv.CONTACT_FROM_EMAIL) ||
    asString(import.meta.env.CONTACT_FROM_EMAIL);
  const toEmail =
    asString(runtimeEnv.CONTACT_TO_EMAIL) ||
    asString(import.meta.env.CONTACT_TO_EMAIL);
  const autoReplyFromEmail =
    asString(runtimeEnv.CONTACT_AUTO_REPLY_FROM_EMAIL) ||
    asString(import.meta.env.CONTACT_AUTO_REPLY_FROM_EMAIL) ||
    fromEmail;
  const turnstileSecret =
    asString(runtimeEnv.TURNSTILE_SECRET_KEY) ||
    asString(import.meta.env.TURNSTILE_SECRET_KEY);
  const allowedHostnames = parseHostnames(
    asString(runtimeEnv.TURNSTILE_ALLOWED_HOSTNAMES) ||
      asString(import.meta.env.TURNSTILE_ALLOWED_HOSTNAMES),
  );
  const rateLimitMax = parsePositiveInt(
    asString(runtimeEnv.CONTACT_RATE_LIMIT_MAX) ||
      asString(import.meta.env.CONTACT_RATE_LIMIT_MAX),
    DEFAULT_RATE_LIMIT_MAX,
    50,
  );
  const rateLimitWindowSeconds = parsePositiveInt(
    asString(runtimeEnv.CONTACT_RATE_LIMIT_WINDOW_SECONDS) ||
      asString(import.meta.env.CONTACT_RATE_LIMIT_WINDOW_SECONDS),
    DEFAULT_RATE_LIMIT_WINDOW_SECONDS,
    3600,
  );

  if (!mailer || !fromEmail || !isValidEmail(toEmail)) {
    return Response.json(
      {
        success: false,
        error: "Contact is temporarily unavailable. Please try again later.",
      },
      { status: 503 },
    );
  }

  if (!turnstileSecret) {
    return Response.json(
      {
        success: false,
        error: "Verification is not configured yet. Try again shortly.",
      },
      { status: 503 },
    );
  }

  const rateLimitCheck = consumeRateLimit({
    key: buildRateLimitKey(context.request),
    maxRequests: rateLimitMax,
    windowSeconds: rateLimitWindowSeconds,
  });

  if (!rateLimitCheck.allowed) {
    return Response.json(
      {
        success: false,
        error: "Too many contact attempts. Please wait and retry.",
      },
      {
        status: 429,
        headers: {
          "retry-after": String(rateLimitCheck.retryAfterSeconds),
        },
      },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await context.request.json();
  } catch {
    return Response.json(
      {
        success: false,
        error: "Invalid request body.",
      },
      { status: 400 },
    );
  }

  if (!rawBody || typeof rawBody !== "object") {
    return Response.json(
      {
        success: false,
        error: "Invalid request payload.",
      },
      { status: 400 },
    );
  }

  const body = rawBody as Record<string, unknown>;
  const honeypot = asString(body.company);
  if (honeypot) {
    return Response.json({ success: true }, { status: 200 });
  }

  const name = asString(body.name);
  const email = asString(body.email).toLowerCase();
  const message = normalizeMessage(asString(body.message));
  const turnstileToken =
    asString(body.turnstileToken) || asString(body["cf-turnstile-response"]);

  if (name.length < 2 || name.length > 80) {
    return Response.json(
      {
        success: false,
        error: "Name must be between 2 and 80 characters.",
      },
      { status: 400 },
    );
  }

  if (!isValidEmail(email) || email.length > 254) {
    return Response.json(
      {
        success: false,
        error: "Please provide a valid email address.",
      },
      { status: 400 },
    );
  }

  if (message.length < 8 || message.length > 4000) {
    return Response.json(
      {
        success: false,
        error: "Message must be between 8 and 4000 characters.",
      },
      { status: 400 },
    );
  }

  if (!turnstileToken) {
    return Response.json(
      {
        success: false,
        error: "Please complete the verification challenge.",
      },
      { status: 400 },
    );
  }

  const remoteIp = asString(context.request.headers.get("cf-connecting-ip"));
  const turnstileResult = await verifyTurnstileToken({
    secret: turnstileSecret,
    token: turnstileToken,
    remoteIp,
    allowedHostnames,
  });

  if (!turnstileResult.ok) {
    return Response.json(
      {
        success: false,
        error: turnstileResult.error || "Verification failed.",
      },
      { status: 400 },
    );
  }

  try {
    await sendContactEmail(mailer, {
      from: `Portfolio Contact <${fromEmail}>`,
      to: [toEmail],
      ...ownerNotification(name, email, message),
    });

    let warning = "";

    try {
      if (autoReplyFromEmail.toLowerCase() === toEmail.toLowerCase()) {
        return Response.json({ success: true, warning: "auto-reply unavailable" });
      }
      await sendContactEmail(mailer, {
        from: `Kevin Sclafani <${autoReplyFromEmail}>`,
        to: [email],
        ...confirmationEmail(name),
      });
    } catch {
      warning = "auto-reply failed to send";
    }

    return Response.json(
      warning ? { success: true, warning } : { success: true },
      { status: 200 },
    );
  } catch (error) {
    console.error("contact submission failed", error);
    return Response.json(
      {
        success: false,
        error: "Unable to send message right now. Please try again shortly.",
      },
      { status: 502 },
    );
  }
};
