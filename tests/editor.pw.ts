import { expect, test, type Page } from "@playwright/test";

async function keys(page: Page, ...sequence: string[]) {
  for (const key of sequence) await page.keyboard.press(key);
}

test("counts and word motions extend a visual selection without changing files", async ({ page }) => {
  await page.goto("/#experience.md");
  const position = page.locator("#position");
  await keys(page, "1", "0", "j", "5", "k");
  await expect(position).toHaveText("6:1");
  await keys(page, "4", "G", "w", "v", "e");
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("Technical");
  await keys(page, "Escape", "0", "3", "l");
  await expect(position).toHaveText("4:4");
  await expect(page).toHaveURL(/#experience\.md$/);
});

test("tabs restore source mode and cursor, then close to the adjacent file", async ({ page }) => {
  await page.goto("/");
  await keys(page, "w", "m", "4", "G", "2", "l", "Space", "e");
  await expect(page).toHaveURL(/#education\.md$/);
  await keys(page, "g", "T");
  await expect(page.locator("#format")).toHaveText("source");
  await expect(page.locator("#position")).toHaveText("4:3");
  await keys(page, "q");
  await expect(page).toHaveURL(/#education\.md$/);
  await expect(page.locator("#format")).toHaveText("markdown");
  await keys(page, "q");
  await expect(page.locator("#dashboard")).toBeVisible();
});

test("a fuzzy file search previews and opens the chosen project", async ({ page }) => {
  await page.goto("/");
  await keys(page, "Space", "f", "f");
  const filter = page.getByRole("combobox", { name: "Search Files" });
  await filter.fill("mxsh");
  await expect(page.locator("#preview h1")).toHaveText("Mux-Sesh");
  await filter.press("Enter");
  await expect(page).toHaveURL(/#projects\/mux-sesh\.md$/);
  await expect(page.locator("#buffer h1")).toHaveText("Mux-Sesh");
});

test("command completion cycles through matches and runs restart", async ({ page }) => {
  await page.goto("/#education.md");
  await keys(page, ":");
  const command = page.getByRole("combobox", { name: "Command" });
  await command.fill("res");
  await command.press("Tab");
  await expect(command).toHaveValue("restart");
  await command.press("ArrowDown");
  await expect(command).toHaveValue("resume");
  await command.press("Shift+Tab");
  await command.press("Enter");
  await expect(page.locator("#dashboard")).toBeVisible();
  await expect(page.locator("#tabs")).toContainText("education.md");
});

test("grep highlights the matched text and opens that line", async ({ page }) => {
  await page.goto("/");
  await keys(page, "Space", "f", "g");
  const filter = page.getByRole("combobox", { name: "Search Text" });
  await filter.fill("tmux");
  const result = page.getByRole("option").filter({ hasText: "projects/mux-sesh.md" })
    .filter({ hasText: "keyboard-driven" });
  await expect(result.locator("mark")).toHaveText("tmux");
  await result.click();
  await expect(page.locator("#buffer .current")).toContainText("picker for tmux");
});

test("an unknown prefix cannot turn a stray key into a tab close", async ({ page }) => {
  await page.goto("/#experience.md");
  for (const prefix of ["g", "y"]) {
    await keys(page, prefix, "q");
    await expect(page.getByRole("heading", { name: "Experience", exact: true })).toBeVisible({ timeout: 1000 });
    await expect(page).toHaveURL(/#experience\.md$/);
  }
});

test("a bad deep link cannot trap Back, and closing contact restores the file URL", async ({ page }) => {
  await page.route("**/api/turnstile", route => route.fulfill({ status: 503, json: {} }));
  await page.goto("/#education.md");
  await page.evaluate(() => { location.hash = "contact"; });
  const dialog = page.getByRole("dialog", { name: "Contact" });
  await dialog.getByRole("button", { name: /Close/ }).click();
  await expect(page).toHaveURL(/#education\.md$/, { timeout: 1000 });
  await page.evaluate(() => { location.hash = "missing.md"; });
  await expect(page.locator("#dashboard")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Education", exact: true })).toBeVisible({ timeout: 1000 });
});

test("a narrow screen can navigate through the picker and the command bar", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await page.getByRole("button", { name: "Search files" }).click();
  await page.getByRole("combobox", { name: "Search Files" }).fill("mxsh");
  await page.getByRole("option", { name: /mux-sesh\.md/ }).click();
  await expect(page.getByRole("heading", { name: "Mux-Sesh" })).toBeVisible();
  const openCommand = page.getByRole("button", { name: "Open command line" });
  const command = page.getByRole("combobox", { name: "Command" });
  await openCommand.click();
  await command.fill("unknown");
  await command.press("Enter");
  await expect(page.getByText(/Unknown command/)).toBeVisible();
  await expect(openCommand).toBeVisible({ timeout: 1000 });
  await openCommand.click();
  await command.fill("edu");
  await page.getByRole("option", { name: /education/ }).click();
  await expect(page.getByRole("heading", { name: "Education", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
});
