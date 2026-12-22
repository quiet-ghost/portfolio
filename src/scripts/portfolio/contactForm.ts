const TURNSTILE_CONFIG_ENDPOINT = "/api/turnstile";
const TURNSTILE_SCRIPT_ID = "cf-turnstile-script";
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

let turnstileScriptPromise: Promise<TurnstileApi | null> | null = null;

const loadTurnstileApi = async (): Promise<TurnstileApi | null> => {
  if (window.turnstile) return window.turnstile;
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise((resolve) => {
    const existingScript = document.getElementById(
      TURNSTILE_SCRIPT_ID,
    );

    if (existingScript) {
      existingScript.addEventListener(
        "load",
        () => resolve(window.turnstile ?? null),
        { once: true },
      );
      existingScript.addEventListener("error", () => resolve(null), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.id = TURNSTILE_SCRIPT_ID;
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.turnstile ?? null);
    script.onerror = () => {
      script.remove();
      turnstileScriptPromise = null;
      resolve(null);
    };
    document.head.append(script);
  });

  return turnstileScriptPromise;
};

const fetchTurnstileSiteKey = async (): Promise<string> => {
  try {
    const response = await fetch(TURNSTILE_CONFIG_ENDPOINT, {
      headers: {
        accept: "application/json",
      },
    });

    if (!response.ok) return "";

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("siteKey" in payload)) return "";
    return typeof payload.siteKey === "string" ? payload.siteKey.trim() : "";
  } catch {
    return "";
  }
};

/** Attach once per page; initialize verification only when the form becomes visible. */
export function bindContactForm(onSent?: (autoReplyFailed: boolean) => void) {
  const contactFormEl = document.querySelector("[data-contact-form]");
  if (!(contactFormEl instanceof HTMLFormElement)) throw new Error("Missing contact form.");
  const contactStatusEl = contactFormEl.querySelector("[data-contact-status]");
  const turnstileSlotEl = contactFormEl.querySelector("[data-turnstile-slot]");
  let turnstileWidgetId: string | null = null;
  let turnstileToken = "";
  let turnstileReady = false;
  let turnstileFailureMessage = "";
  let turnstileInitInFlight: Promise<void> | null = null;

  const setContactStatus = (
    message: string,
    tone: "muted" | "pending" | "success" | "error" = "muted",
  ): void => {
    if (!(contactStatusEl instanceof HTMLElement)) return;

    contactStatusEl.textContent = message;
    contactStatusEl.classList.remove("is-pending", "is-success", "is-error");

    if (tone === "pending") contactStatusEl.classList.add("is-pending");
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

  const initContactTurnstile = async (): Promise<void> => {
    if (!(turnstileSlotEl instanceof HTMLElement)) return;

    if (turnstileReady && turnstileWidgetId) return;

    if (turnstileInitInFlight) {
      await turnstileInitInFlight;
      return;
    }

    const initTask = async (): Promise<void> => {
      turnstileFailureMessage = "";
      setContactStatus("loading verification...", "pending");

      const siteKey = await fetchTurnstileSiteKey();
      if (!siteKey) {
        turnstileFailureMessage =
          "Verification is unavailable. Try again later or use a social link.";
        setContactStatus(turnstileFailureMessage, "error");
        return;
      }

      const turnstileApi = await loadTurnstileApi();
      if (!turnstileApi) {
        turnstileFailureMessage =
          "verification failed to load. retry in a moment";
        setContactStatus(turnstileFailureMessage, "error");
        return;
      }

      try {
        turnstileWidgetId = turnstileApi.render(turnstileSlotEl, {
          sitekey: siteKey,
          theme: "dark",
          action: TURNSTILE_ACTION,
          callback: (token: string) => {
            turnstileToken = token;
            turnstileFailureMessage = "";
            if (!submitting && !contactStatusEl?.classList.contains("is-success")) {
              setContactStatus("Verification complete.", "success");
            }
          },
          "expired-callback": () => {
            turnstileToken = "";
            setContactStatus("verification expired. please retry", "error");
          },
          "error-callback": (errorCode?: string) => {
            turnstileToken = "";
            turnstileFailureMessage = turnstileClientErrorMessage(errorCode);
            setContactStatus(turnstileFailureMessage, "error");
          },
        });

        turnstileReady = true;
        if (!turnstileToken) setContactStatus("Complete verification, then send.", "muted");
      } catch {
        turnstileFailureMessage = "verification failed to initialize";
        setContactStatus(turnstileFailureMessage, "error");
      }
    };

    turnstileInitInFlight = initTask().finally(() => {
      turnstileInitInFlight = null;
    });
    await turnstileInitInFlight;
  };

  const submitButton = contactFormEl.querySelector("button[type=submit]");
  let submitting = false;

  contactFormEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    const formData = new FormData(contactFormEl);
    const field = (name: string) => String(formData.get(name) ?? "").trim();
    const company = field("company");
    const name = field("name");
    const email = field("email");
    const message = field("message");
    if (company || name.length < 2 || !email || message.length < 8) {
      setContactStatus("Enter your name, email and a message of at least 8 characters.", "error");
      return;
    }

    submitting = true;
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
      setContactStatus("Sending message…", "pending");
      try {
        const response = await fetch("/api/contact", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ name, email, message, company, turnstileToken: token }),
        });
        const result: unknown = await response.json();
        if (!result || typeof result !== "object" || !response.ok ||
            !("success" in result) || result.success !== true) {
          const error = result && typeof result === "object" && "error" in result && typeof result.error === "string"
            ? result.error : "Message not sent. Please try again.";
          setContactStatus(error, "error");
          return;
        }
        contactFormEl.reset();
        const autoReplyFailed = "warning" in result;
        if (onSent) {
          setContactStatus("", "muted");
          onSent(autoReplyFailed);
        } else {
          setContactStatus(
            autoReplyFailed ? "Message sent. Your confirmation email could not be sent." : "Message sent. Thanks for reaching out!",
            "success",
          );
        }
      } catch {
        setContactStatus("Delivery unconfirmed. Check your connection and try again.", "error");
      } finally {
        turnstileToken = "";
        api.reset(widget);
      }
    } finally {
      submitting = false;
      if (submitButton instanceof HTMLButtonElement) submitButton.disabled = false;
    }
  });
  return initContactTurnstile;
}
