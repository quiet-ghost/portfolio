const TURNSTILE_CONFIG_ENDPOINT = "/api/turnstile";
const TURNSTILE_ACTION = "contact_form";

type TurnstileRenderOptions = {
  sitekey: string;
  action?: string;
  theme?: "auto" | "dark" | "light";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: (errorCode?: string) => void;
};

interface TurnstileApi {
  render: (
    container: string | HTMLElement,
    options: TurnstileRenderOptions,
  ) => string;
  reset: (widgetId?: string) => void;
  getResponse: (widgetId?: string) => string;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const loadTurnstileApi = async (): Promise<TurnstileApi | null> => {
  if (window.turnstile) return window.turnstile;
  return new Promise(resolve => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    const failed = () => {
      script.remove();
      resolve(null);
    };
    script.onerror = failed;
    script.onload = () => window.turnstile ? resolve(window.turnstile) : failed();
    document.head.append(script);
  });
};

const fetchTurnstileSiteKey = async (): Promise<string> => {
  try {
    const response = await fetch(TURNSTILE_CONFIG_ENDPOINT);

    if (!response.ok) return "";

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("siteKey" in payload)) return "";
    return typeof payload.siteKey === "string" ? payload.siteKey.trim() : "";
  } catch {
    return "";
  }
};

/** Attach once per page; initialize verification only when the form becomes visible. */
export function bindContactForm(onSent: (autoReplyFailed: boolean) => void) {
  const contactFormEl = document.querySelector("[data-contact-form]");
  if (!(contactFormEl instanceof HTMLFormElement)) throw new Error("Missing contact form.");
  const contactStatusEl = contactFormEl.querySelector("[data-contact-status]");
  const sendError = contactFormEl.querySelector("[data-send-error]");
  if (!sendError) throw new Error("Missing contact delivery status.");
  const turnstileSlotEl = contactFormEl.querySelector("[data-turnstile-slot]");
  if (!(turnstileSlotEl instanceof HTMLElement)) throw new Error("Missing verification slot.");
  let turnstileWidgetId: string | null = null;
  let turnstileToken = "";
  let turnstileFailureMessage = "";
  let turnstileInitInFlight: Promise<void> | null = null;

  const setContactStatus = (
    message: string,
    tone: "muted" | "success" | "error" = "muted",
  ): void => {
    if (!(contactStatusEl instanceof HTMLElement)) return;

    contactStatusEl.textContent = message;
    contactStatusEl.classList.remove("is-success", "is-error");

    if (tone === "success") contactStatusEl.classList.add("is-success");
    if (tone === "error") contactStatusEl.classList.add("is-error");
  };

  const turnstileClientErrorMessage = (errorCode = ""): string => {
    if (errorCode.startsWith("110200")) {
      return "turnstile domain not authorized (add localhost/127.0.0.1 in widget hostnames)";
    }
    if (errorCode.startsWith("110100") || errorCode.startsWith("110110")) {
      return "turnstile site key is invalid. check TURNSTILE_SITE_KEY";
    }
    if (errorCode.startsWith("102") || errorCode.startsWith("106")) {
      return "turnstile widget config invalid. review widget parameters";
    }
    return "verification error. please retry";
  };

  const renderVerification = async (slot: HTMLElement) => {
    setContactStatus("Loading verification…");
    const siteKey = await fetchTurnstileSiteKey();
    if (!siteKey) {
      setContactStatus("Verification is unavailable. Try again later or use a social link.", "error");
      return;
    }
    const api = await loadTurnstileApi();
    if (!api) {
      setContactStatus("Verification failed to load. Retry in a moment.", "error");
      return;
    }

    setContactStatus("Complete verification, then send.");
    try {
      turnstileWidgetId = api.render(slot, {
        sitekey: siteKey,
        theme: "dark",
        action: TURNSTILE_ACTION,
        callback: token => {
          turnstileToken = token;
          turnstileFailureMessage = "";
          if (!submitting && !sendError.textContent) setContactStatus("Verification complete.", "success");
        },
        "expired-callback": () => {
          turnstileToken = "";
          setContactStatus("Verification expired. Please retry.", "error");
        },
        "error-callback": code => {
          turnstileToken = "";
          turnstileFailureMessage = turnstileClientErrorMessage(code);
          setContactStatus(turnstileFailureMessage, "error");
        },
      });
    } catch {
      setContactStatus("Verification failed to initialize. Please retry.", "error");
    }
  };

  // Opening the dialog and submitting it can both request the same widget.
  const initContactTurnstile = async () => {
    if (turnstileWidgetId) return;
    return turnstileInitInFlight ??= renderVerification(turnstileSlotEl).finally(() => {
      turnstileInitInFlight = null;
    });
  };

  const submitButton = contactFormEl.querySelector("button[type=submit]");
  const fields = contactFormEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[required], textarea[required]");
  let submitting = false;

  contactFormEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    sendError.textContent = "";
    const formData = new FormData(contactFormEl);
    const field = (name: string) => String(formData.get(name) ?? "").trim();
    const company = field("company");
    const name = field("name");
    const email = field("email");
    const message = field("message");
    if (company || name.length < 2 || !email || message.length < 8) {
      sendError.textContent = "Enter your name, email and a message of at least 8 characters.";
      return;
    }

    submitting = true;
    fields.forEach(field => { field.readOnly = true; });
    if (submitButton instanceof HTMLButtonElement) submitButton.disabled = true;
    try {
      await initContactTurnstile();
      const widget = turnstileWidgetId;
      const api = window.turnstile;
      if (!widget || !api) return;

      const token = api.getResponse(widget) || turnstileToken;
      if (!token) {
        setContactStatus(turnstileFailureMessage || "Complete the verification first.", "error");
        return;
      }
      setContactStatus("Sending message…");
      try {
        const response = await fetch(contactFormEl.action, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ name, email, message, company, turnstileToken: token }),
        });
        const result: unknown = await response.json();
        if (!result || typeof result !== "object" || !response.ok ||
            !("success" in result) || result.success !== true) {
          const error = result && typeof result === "object" && "error" in result && typeof result.error === "string"
            ? result.error : "Message not sent. Please try again.";
          sendError.textContent = error;
          return;
        }
        contactFormEl.reset();
        onSent("warning" in result);
      } catch {
        sendError.textContent = "Delivery unconfirmed. Check your connection and try again.";
      } finally {
        setContactStatus("");
        turnstileToken = "";
        api.reset(widget);
      }
    } finally {
      submitting = false;
      fields.forEach(field => { field.readOnly = false; });
      if (submitButton instanceof HTMLButtonElement) submitButton.disabled = false;
    }
  });
  return initContactTurnstile;
}
