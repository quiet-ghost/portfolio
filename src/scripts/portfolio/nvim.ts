import { bindCommandLine } from "./commandLine";
import { element } from "./editorDom";
import { bindFilePicker, type PortfolioFile } from "./filePicker";
import { bindContactForm } from "./contactForm";
import { createBufferSelection } from "./bufferSelection";

const dashboard = element("#dashboard");
const buffer = element("#buffer");
const visual = createBufferSelection(buffer, element("#visual-mode"));

const contactDialog = element("#contact-dialog", HTMLDialogElement);
const compose = element("#contact-compose");
const sent = element("#contact-sent");
const contactTitle = element("#contact-title");
const sentClose = element("#contact-sent button");
const prepareContact = bindContactForm((autoReplyFailed) => {
  compose.hidden = true;
  sent.hidden = false;
  element("#confirmation-warning").hidden = !autoReplyFailed;
  contactTitle.textContent = "✓ Message sent";
  contactDialog.scrollTop = 0;
  if (contactDialog.open) sentClose.focus();
});

function openContact() {
  contactDialog.showModal();
  if (!sent.hidden) {
    sentClose.focus();
    return;
  }
  contactDialog.querySelector<HTMLInputElement>('[name="name"]')?.focus();
  void prepareContact();
}

for (const close of contactDialog.querySelectorAll("[data-close-contact]")) {
  close.addEventListener("click", () => contactDialog.close());
}
contactDialog.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    if (!compose.hidden) contactDialog.querySelector("form")?.requestSubmit();
  }
});
contactDialog.addEventListener("close", () => {
  sent.hidden = true;
  compose.hidden = false;
  contactTitle.textContent = "Contact";
  if (location.hash === "#contact" || location.hash === "#contact.json") {
    const fileHash = activeTab ? `#${activeTab.file.name}` : "";
    history.replaceState(null, "", location.pathname + location.search + fileHash);
  }
});

const buttons = Array.from(dashboard.querySelectorAll("button"));
const files = Array.from(document.querySelectorAll<HTMLTemplateElement>("template[data-file]"), template => ({
  name: template.dataset.file ?? "",
  template,
  lines: Array.from(template.content.querySelectorAll("li"), line => line.dataset.source ?? ""),
}));
const filePicker = bindFilePicker(openFile);

let cursor = 0;
type KeyHint = readonly [key: string, label: string];

const findKeys = [
  ["f", "Files", "find"], ["g", "Search text", "grep"], ["b", "Open buffers", "buffers"],
  ["j", "Current file", "current"], ["h", "Keymaps", "help"],
] as const;
const visualKeys: KeyHint[] = [
  ["h", "Left"], ["j", "Down"], ["k", "Up"], ["l", "Right"],
  ["w", "Next word"], ["b", "Previous word"], ["e", "Word end"],
  ["0", "Line start"], ["$", "Line end"], ["o", "Swap ends"],
  ["v", "Character mode"], ["V", "Line mode"], ["y", "Copy"],
];

const panel = element("#which-key");
const trigger = element("#shortcuts");
const options = element("#key-options");
let prefix = "";
let motionCount = 0;
let yankTimer = 0;

function showKeys(value: string) {
  clearTimeout(yankTimer);
  if (value !== "g") {
    motionCount = 0;
    element("#pending").textContent = "";
  }
  prefix = value;
  panel.hidden = !value;
  trigger.setAttribute("aria-expanded", String(Boolean(value)));
  if (!value) return;

  const hints: KeyHint[] = [];
  if (value === "y") {
    hints.push(["y", "Copy current line"]);
    yankTimer = window.setTimeout(() => showKeys(""), 1500);
  } else if (value === "g") {
    hints.push(["g", motionCount ? `Line ${motionCount}` : "First line"]);
    if (!visual.active && openTabs.size) hints.push(["t", "Next tab"], ["T", "Previous tab"]);
  } else if (visual.active) {
    hints.push(...visualKeys, ["g", "+goto"]);
  } else if (value === " f") {
    for (const [key, label] of findKeys) hints.push([key, label]);
  } else {
    hints.push(["f", "+Find"], ["p", "Projects"], ["i", "About me"], ["w", "Experience"],
      ["e", "Education"], ["c", "Contact"], ["r", "Résumé"], ["?", "Keymaps"]);
    if (activeTab) {
      hints.push(["v", "Visual"], ["V", "Visual line"], ["y", "+yank"], ["q", "Close tab"]);
      if (activeTab.file.name.endsWith(".md")) hints.push(["m", "Markdown / source"]);
    }
  }
  const mode = visual.active ? "+Visual" : "+Normal";
  const group = value === "g" ? "+goto" : value === " f" ? "+Find" : value === "y" ? "+yank" : "Space";
  element("#key-prefix").textContent = `${mode} » ${group}`;
  options.replaceChildren();
  for (const [key, label] of hints) {
    const option = document.createElement("button");
    const shortcut = document.createElement("kbd");
    shortcut.textContent = key;
    option.classList.toggle("group", label.startsWith("+"));
    option.append(shortcut, label);
    option.addEventListener("click", () => handleKey(key));
    options.append(option);
  }
  options.scrollTop = 0;
}

trigger.addEventListener("click", () => showKeys(prefix ? "" : " "));
element("#back-keys").addEventListener("click", () => handleKey("Backspace"));
element("#hide-keys").addEventListener("click", () => showKeys(""));
document.addEventListener("pointerdown", event => {
  if ((prefix || motionCount) && event.target instanceof Element && !event.target.closest("#which-key, #shortcuts")) showKeys("");
});

function moveCursor(index: number, scroll: "nearest" | "center" | "none" = "nearest") {
  const home = buffer.hidden;
  const rows = home
    ? buttons.filter(button => button.getClientRects().length)
    : Array.from(buffer.querySelectorAll("li"));
  cursor = Math.min(Math.max(0, index), rows.length - 1);
  for (const [i, row] of rows.entries()) {
    row.classList.toggle("current", i === cursor);
    if (!home) row.dataset.number = String(i === cursor ? i + 1 : Math.abs(i - cursor));
  }
  if (home) {
    if (document.activeElement instanceof HTMLButtonElement) buttons[cursor]?.focus({ preventScroll: true });
  } else {
    buffer.focus({ preventScroll: true });
    const column = visual.draw(cursor);
    element("#position").textContent = `${cursor + 1}:${column + 1}`;
    element("#percent").textContent = `${Math.round((cursor + 1) * 100 / rows.length)}%`;
  }
  if (scroll !== "none") rows[cursor]?.scrollIntoView({ block: scroll });
}

buffer.addEventListener("click", event => {
  if (!(event.target instanceof Element) || event.target.closest("a")) return;
  if (event.detail > 1 || window.getSelection()?.isCollapsed === false) return;
  const row = event.target.closest("li");
  if (row) moveCursor(visual.placeAt(row, event.clientX, event.clientY), "none");
});

type FileTab = {
  file: PortfolioFile;
  line: number;
  column: number;
  scrollTop: number;
  raw: boolean;
};

const openTabs = new Map<PortfolioFile, FileTab>();
let activeTab: FileTab | undefined;

function saveTab() {
  if (!activeTab) return;
  activeTab.line = cursor;
  activeTab.column = visual.column;
  activeTab.scrollTop = buffer.scrollTop;
  activeTab.raw = buffer.classList.contains("raw");
}

function renderTabs() {
  const strip = element("#tabs");
  strip.replaceChildren();
  element("#start").hidden = openTabs.size > 0;
  element("#home").toggleAttribute("data-active", !activeTab && openTabs.size > 0);
  for (const tab of openTabs.values()) {
    const group = document.createElement("span");
    const select = document.createElement("button");
    select.textContent = tab.file.name.split("/").pop() ?? tab.file.name;
    select.title = tab.file.name;
    select.onclick = () => openFile(tab.file);
    const close = document.createElement("button");
    close.textContent = "×";
    close.setAttribute("aria-label", `Close ${tab.file.name}`);
    close.onclick = () => closeTab(tab);
    group.append(select, close);
    if (tab === activeTab) {
      group.dataset.active = "";
      select.setAttribute("aria-current", "page");
    }
    strip.append(group);
  }
  strip.querySelector("[data-active]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function cycleTab(direction: number) {
  const tabs = Array.from(openTabs.values());
  if (!tabs.length) return;
  const index = activeTab ? tabs.indexOf(activeTab) : direction > 0 ? -1 : 0;
  openFile(tabs[(index + direction + tabs.length) % tabs.length].file);
}

function closeTab(tab = activeTab) {
  if (!tab) return;
  const index = Array.from(openTabs.values()).indexOf(tab);
  openTabs.delete(tab.file);
  if (tab !== activeTab) {
    renderTabs();
    return;
  }
  activeTab = undefined;
  const remaining = Array.from(openTabs.values());
  const next = remaining[index] ?? remaining[index - 1];
  if (next) openFile(next.file);
  else run("home");
}

function openFile(file: PortfolioFile, line?: number) {
  showKeys("");
  if (file.name === "contact.json") return openContact();
  if (file.name === "resume.pdf") {
    const link = file.template.content.querySelector("a");
    if (link) window.open(link.href, "_blank", "noopener,noreferrer");
    return;
  }
  saveTab();
  const tab = openTabs.get(file) ?? { file, line: 0, column: 0, scrollTop: 0, raw: false };
  openTabs.set(file, tab);
  activeTab = tab;
  renderTabs();
  dashboard.hidden = true;
  buffer.hidden = false;
  element("#path").textContent = file.name;
  if (location.hash !== "#" + file.name) history.pushState(null, "", "#" + file.name);
  const bytes = new TextEncoder().encode(file.lines.join("\n")).length;
  element("#size").textContent = bytes < 1024 ? `${bytes}B` : `${(bytes / 1024).toFixed(2)}kB`;
  const format = element("#format");
  const markdown = file.name.endsWith(".md");
  format.toggleAttribute("disabled", !markdown);
  format.title = markdown ? "Toggle Markdown source (m)" : "";
  format.hidden = false;
  format.textContent = markdown ? (tab.raw ? "source" : "markdown") : file.name.split(".").pop() ?? "";
  buffer.classList.toggle("raw", tab.raw);
  buffer.replaceChildren(file.template.content.cloneNode(true));
  visual.load(line === undefined ? tab.column : 0);
  moveCursor(line ?? tab.line, line === undefined ? "none" : "center");
  if (line === undefined) buffer.scrollTop = tab.scrollTop;
}

function run(action: string) {
  showKeys("");
  visual.reset();
  if (action === "cmdline") {
    commandLine.open(true);
  } else if (action === "contact") {
    openContact();
  } else if (action === "close") {
    filePicker.close();
  } else if (action === "home") {
    saveTab();
    activeTab = undefined;
    renderTabs();
    buffer.hidden = true;
    dashboard.hidden = false;
    element("#path").textContent = "[No Name]";
    if (location.hash) history.pushState(null, "", location.pathname + location.search);
    element("#format").hidden = true;
    element("#size").textContent = "";
    element("#position").textContent = "0:0";
    element("#percent").textContent = "100%";
    moveCursor(0);
  } else if (action === "markdown" && activeTab?.file.name.endsWith(".md")) {
    const raw = buffer.classList.toggle("raw");
    visual.load(visual.column);
    element("#format").textContent = raw ? "source" : "markdown";
    moveCursor(cursor);
  } else if (action === "current" && activeTab) {
    filePicker.open("current", [activeTab.file]);
  } else if (action === "buffers") {
    filePicker.open("buffers", files.filter(file => openTabs.has(file)));
  } else if (action === "find" || action === "projects" || action === "grep" || action === "help" || action === "current") {
    filePicker.open(action === "current" ? "grep" : action, files);
  } else {
    const file = files.find(entry => entry.name === action);
    if (file) openFile(file);
  }
}

const commands = new Map<string, () => void>([
  ["about", () => run("whoami.lua")],
  ["restart", () => run("home")],
  ["find", () => run("find")],
  ["grep", () => run("grep")],
  ["q", () => closeTab()],
  ["quit", () => closeTab()],
  ["tabclose", () => closeTab()],
  ["tabnext", () => cycleTab(1)],
  ["tabprevious", () => cycleTab(-1)],
]);
for (const button of buttons) {
  const { command, action } = button.dataset;
  if (command && action) commands.set(command, () => run(action));
}

const commandLine = bindCommandLine(commands);

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-action]")) {
  button.addEventListener("click", () => run(button.dataset.action ?? ""));
}
buttons.forEach((button, i) => button.addEventListener("focus", () => {
  if (i !== cursor || !button.classList.contains("current")) moveCursor(i);
}));

document.addEventListener("keydown", event => {
  if (contactDialog.open || filePicker.active || commandLine.active || event.metaKey || event.altKey || event.isComposing) return;
  const { key } = event;
  if (["Shift", "Control", "Meta", "Alt"].includes(key)) return;
  if (event.ctrlKey) {
    if (!buffer.hidden && (key === "d" || key === "u")) {
      event.preventDefault();
      showKeys("");
      const height = buffer.querySelector("li")?.offsetHeight || 24;
      const step = Math.max(1, Math.floor(buffer.clientHeight / height / 2));
      moveCursor(cursor + (key === "d" ? step : -step), "center");
    }
    return;
  }
  if (key === "Enter" && (event.target instanceof HTMLAnchorElement || event.target instanceof HTMLButtonElement)) return;
  if (event.repeat && key === "y") return;
  if (handleKey(key)) event.preventDefault();
});

function handleKey(key: string) {
  const previous = prefix;
  const sequence = previous + key;
  if (!visual.active) element("#visual-mode").textContent = "";
  if (!buffer.hidden && !previous && /^\d$/.test(key) && (key !== "0" || motionCount)) {
    motionCount = Math.min(Number.MAX_SAFE_INTEGER, motionCount * 10 + Number(key));
    element("#pending").textContent = String(motionCount);
    return true;
  }
  if (motionCount && sequence === "g") {
    showKeys("g");
    return true;
  }
  const count = motionCount;
  const steps = count || 1;
  showKeys("");
  if ((previous || count) && (key === "Escape" || key === "Backspace")) {
    if (key === "Backspace" && previous && previous !== " ") showKeys(" ");
    return true;
  }
  if (key === " ") {
    showKeys(" ");
    return true;
  }
  if (previous === " f") {
    const match = findKeys.find(([shortcut]) => shortcut === key.toLowerCase());
    if (match) run(match[2]);
    return true;
  }
  if (previous === "g") {
    if (key === "g") moveCursor(steps - 1);
    else if (!visual.active && key === "t") cycleTab(1);
    else if (!visual.active && key === "T") cycleTab(-1);
    return true;
  }
  if (previous === "y") {
    if (key === "y") void visual.yank();
    return true;
  }
  if (!visual.active && (buffer.hidden || previous === " ")) {
    if (sequence === " f") {
      showKeys(sequence);
      return true;
    }
    const shortcut = buttons.find(button => button.dataset.key === (key === "a" ? "i" : key));
    if (shortcut) {
      shortcut.click();
      return true;
    }
  }
  if (!buffer.hidden && (key === "v" || key === "V")) {
    visual.toggle(key === "V" ? "line" : "character");
    moveCursor(cursor);
  } else if (!buffer.hidden && ["h", "l", "ArrowLeft", "ArrowRight", "0", "$", "Home", "End"].includes(key)) {
    visual.horizontal(key, steps);
    moveCursor(cursor);
  } else if (!buffer.hidden && ["w", "b", "e"].includes(key)) {
    moveCursor(visual.word(key, steps));
  } else if (key === "G") moveCursor(count ? count - 1 : Infinity);
  else if (key === "j" || key === "ArrowDown") moveCursor(cursor + steps);
  else if (key === "k" || key === "ArrowUp") moveCursor(cursor - steps);
  else if (visual.active) {
    if (key === "Escape") visual.reset();
    else if (key === "y") void visual.yank();
    else if (key === "o") moveCursor(visual.swapEnds());
    else if (key === "g") showKeys("g");
    else if (key === "Tab") {
      visual.reset();
      return false;
    }
  } else if (!buffer.hidden && key === "y") showKeys("y");
  else if (sequence === "g") showKeys(sequence);
  else if (key === ":") commandLine.open();
  else if (key === "Escape") run("home");
  else if (key === "q") closeTab();
  else if (key === "?") run("help");
  else if (key === "m") run("markdown");
  else if (key === "Enter") {
    if (buffer.hidden) buttons[cursor]?.click();
    else buffer.querySelector<HTMLAnchorElement>(".current a")?.click();
  } else return false;
  return true;
}

// Only navigate to known portfolio files; loading a shared URL must never spawn a PDF tab.
function restoreLocation() {
  if (location.hash === "#about.md") history.replaceState(null, "", "#whoami.lua");
  const hash = location.hash.slice(1);
  const file = files.find(entry => entry.name === hash && entry.name !== "resume.pdf");
  if (filePicker.active) filePicker.close();
  commandLine.close();
  if (hash === "contact" || hash === "contact.json") {
    if (!contactDialog.open) run("contact");
    return;
  }
  if (contactDialog.open) contactDialog.close();
  if (file) return openFile(file);
  // Normalize unknown hashes in place. Pushing a new entry here would trap Back.
  if (hash) history.replaceState(null, "", location.pathname + location.search);
  run("home");
}

window.addEventListener("popstate", restoreLocation);
if (location.hash) restoreLocation();
