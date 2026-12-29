import { expect, test, type Page } from "@playwright/test";

// Exercise the real form while keeping verification and delivery entirely local.
async function compose(page: Page) {
  await page.route("**/api/turnstile", route => route.fulfill({ json: { siteKey: "local" } }));
  await page.route("https://challenges.cloudflare.com/**", route => route.fulfill({
    contentType: "text/javascript",
    body: `window.turnstile = {
      render(slot, options) {
        this.verify = () => options.callback("verified");
        this.verify();
        return "widget";
      },
      getResponse() { return "verified"; },
      reset() {
        queueMicrotask(() => {
          this.verify();
          document.dispatchEvent(new Event("verified-again"));
        });
      }
    };`,
  }));
  await page.goto("/#contact");
  const form = page.getByRole("dialog", { name: "Contact" });
  await form.getByLabel("Name").fill("Alex Morgan");
  await form.getByLabel("Reply email").fill("alex@example.com");
  await form.getByLabel("Message").fill("Can we talk about the project?");
  await expect(form.getByRole("status")).toHaveText("Verification complete.");
  return form;
}

test("fields stay protected until the submitted message is confirmed", async ({ page }) => {
  const { promise: hold, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/contact", async route => {
    await hold;
    await route.fulfill({ json: { success: true } });
  });
  const form = await compose(page);
  const sending = page.waitForRequest("**/api/contact");
  await form.getByRole("button", { name: "Send message" }).click();
  const request = await sending;
  try {
    expect(request.postDataJSON()).toMatchObject({ message: "Can we talk about the project?" });
    for (const field of ["Name", "Reply email", "Message"]) {
      await expect(form.getByLabel(field)).not.toBeEditable({ timeout: 1000 });
    }
  } finally {
    release();
  }
  await expect(page.getByText("Thanks for reaching out!")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /send a message/i }).click();
  await expect(form.getByLabel("Message")).toBeEditable();
  await expect(form.getByLabel("Message")).toHaveValue("");
});

test("reverification cannot overwrite a send error or lose the draft", async ({ page }) => {
  let attempt = 0;
  await page.route("**/api/contact", route => route.fulfill(++attempt === 1
    ? { status: 502, json: { success: false, error: "Message not sent. Please retry." } }
    : { json: { success: true, warning: "auto-reply failed" } }));
  const form = await compose(page);
  await page.evaluate(() => {
    document.addEventListener("verified-again", () => document.body.dataset.verified = "again");
  });
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-verified", "again");
  await expect(form.getByRole("alert")).toHaveText("Message not sent. Please retry.");
  await expect(form.getByText("Verification complete.")).toHaveCount(0);
  await expect(form.getByLabel("Message")).toBeEditable();
  await expect(form.getByLabel("Message")).toHaveValue("Can we talk about the project?");
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText(/confirmation email couldn’t be delivered/)).toBeVisible();
});

test("a failed verification script can be retried by reopening contact", async ({ page }) => {
  await page.route("**/api/turnstile", route => route.fulfill({ json: { siteKey: "local" } }));
  let attempts = 0;
  await page.route("https://challenges.cloudflare.com/**", route => route.fulfill({
    contentType: "text/javascript",
    body: ++attempts === 1 ? "" : `window.turnstile = {
      render(slot, options) { options.callback("verified"); return "widget"; }
    }`,
  }));

  await page.goto("/#contact");
  const status = page.getByRole("dialog", { name: "Contact" }).getByRole("status");
  await expect(status).toContainText("failed to load");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /send a message/i }).click();
  await expect(status).toHaveText("Verification complete.");
});
