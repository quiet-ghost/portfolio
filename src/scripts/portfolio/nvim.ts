import { bindContactForm } from "./contactForm";
import { createBufferSelection } from "./bufferSelection";

function element(selector: string) {
  const node = document.querySelector(selector);
  if (!(node instanceof HTMLElement)) throw new Error(`Missing portfolio element: ${selector}`);
  return node;
}

const dashboard = element("#dashboard");
const buffer = element("#buffer");
const visual = createBufferSelection(buffer, element("#visual-mode"));

function pickerControls() {
  const dialog = document.querySelector("#file-picker");
  const input = dialog?.querySelector("input");
  if (!(dialog instanceof HTMLDialogElement) || !input) throw new Error("Missing portfolio file picker.");
  return { dialog, input };
}

const { dialog, input } = pickerControls();

const contactPanel = element("#contact-dialog");
if (!(contactPanel instanceof HTMLDialogElement)) throw new Error("Missing contact dialog.");
const contactDialog = contactPanel;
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
    history.replaceState(null, "", location.pathname + location.search);
  }
});

const buttons = Array.from(dashboard.querySelectorAll("button"));
const files = Array.from(document.querySelectorAll<HTMLTemplateElement>("template[data-file]"), template => ({
  name: template.dataset.file ?? "",
  template,
  lines: Array.from(template.content.querySelectorAll("li"), line => line.dataset.source ?? ""),
}));
type PortfolioFile = (typeof files)[number];
type Picker = "find" | "projects" | "grep" | "current" | "help" | "buffers";
type Match = { file: PortfolioFile; line: number; label: string };

let picker: Picker = "find";
let matches: Match[] = [];
let selected = 0;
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

// Prefer contiguous matches, but allow abbreviations like "mxsh" for mux-sesh.
function fuzzyScore(name: string, query: string) {
  if (!query) return 0;
  let last = -1;
  let score = 0;
  for (const char of query) {
    const index = name.indexOf(char, last + 1);
    if (index < 0) return -1;
    score += index === last + 1 ? 3 : 1;
    last = index;
  }
  return score;
}

function searchFiles(query: string): Match[] {
  if (picker === "help") {
    const file = files.find(entry => entry.name === "keymaps.md");
    if (!file) return [];
    return file.lines.flatMap((text, line) => {
      if (!text.startsWith("## ")) return [];
      const label = text.slice(3);
      const score = fuzzyScore(label.toLowerCase(), query);
      return score < 0 ? [] : [{ file, line, label, score }];
    }).sort((a, b) => b.score - a.score);
  }
  if ((picker === "grep" && query) || picker === "current") {
    const scope = picker === "current" ? files.filter(file => file === activeTab?.file) : files;
    return scope.flatMap(file => file.lines.flatMap((text, line) =>
      text.toLowerCase().includes(query) ? [{ file, line, label: `${file.name}:${line + 1}: ${text}` }] : []
    ));
  }
  return files
    .filter(file => picker !== "buffers" || openTabs.has(file))
    .filter(file => picker !== "projects" || file.name.startsWith("projects/"))
    .map(file => ({ file, line: 0, label: file.name, score: fuzzyScore(file.name.toLowerCase(), query) }))
    .filter(match => match.score >= 0)
    .sort((a, b) => b.score - a.score);
}

function highlight(index: number) {
  const preview = element("#preview");
  preview.replaceChildren();
  input.removeAttribute("aria-activedescendant");
  selected = index;
  const match = matches[index];
  if (!match) return;
  for (const [i, row] of element("#results").querySelectorAll("button").entries()) {
    row.setAttribute("aria-selected", String(i === index));
    if (i === index) {
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    }
  }
  if (picker === "help") {
    for (const [line, text] of match.file.lines.entries()) {
      if (!text.startsWith("## ")) continue;
      const [binding, heading] = text.slice(3).split("  ·  ");
      const section = document.createElement("section");
      section.className = "help-topic";
      const title = document.createElement("h2");
      title.textContent = heading;
      const keys = document.createElement("kbd");
      keys.textContent = binding;
      if (line === match.line) keys.className = "selected";
      title.append(keys);
      const detail = document.createElement("p");
      detail.textContent = match.file.lines[line + 1];
      section.append(title, detail);
      preview.append(section);
    }
    const tag = preview.querySelector("kbd.selected");
    if (tag instanceof HTMLElement) preview.scrollTop = tag.offsetTop - preview.clientHeight / 4;
    return;
  }
  preview.append(match.file.template.content.cloneNode(true));
  const current = preview.querySelectorAll("li")[match.line];
  current?.classList.add("current");
  if (current) preview.scrollTop = current.offsetTop - preview.clientHeight / 3;
}

function choose(index: number) {
  const match = matches[index];
  if (!match) return;
  if (picker === "find" && match.file.name === "keymaps.md") {
    run("help");
    return;
  }
  dialog.close();
  const jump = picker === "help" || picker === "current" || (picker === "grep" && input.value.trim() !== "");
  openFile(match.file, jump ? match.line : undefined);
}

function appendMatch(target: HTMLElement, label: string, query: string) {
  let offset = 0;
  for (const char of query) {
    const index = label.toLowerCase().indexOf(char, offset);
    if (index < 0) break;
    const mark = document.createElement("mark");
    mark.textContent = label[index];
    target.append(label.slice(offset, index), mark);
    offset = index + 1;
  }
  target.append(label.slice(offset));
}

function filterFiles() {
  const query = input.value.trim().toLowerCase();
  matches = searchFiles(query).reverse();
  const results = element("#results");
  results.textContent = matches.length ? "" : "No matches";
  const total = picker === "grep" && query ? matches.length : searchFiles("").length;
  element("output").textContent = `${matches.length} / ${total}`;
  matches.forEach(({ label }, i) => {
    const button = document.createElement("button");
    button.id = `result-${i}`;
    button.setAttribute("role", "option");
    button.tabIndex = -1;
    if (picker === "find" || picker === "projects" || picker === "buffers") {
      button.className = `file ${label.split(".").pop()}`;
    }
    appendMatch(button, label, query);
    button.onclick = () => choose(i);
    results.append(button);
  });
  highlight(matches.length - 1);
}

function run(action: string) {
  showKeys("");
  visual.reset();
  if (action === "cmdline") {
    openCommandLine();
    suggestCommands(true);
  } else if (action === "contact") {
    openContact();
  } else if (action === "close") {
    dialog.close();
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
    visual.load(0);
    element("#format").textContent = raw ? "source" : "markdown";
    buffer.focus({ preventScroll: true });
    moveCursor(cursor);
  } else if (action === "find" || action === "projects" || action === "grep" || action === "current" || action === "help" || action === "buffers") {
    picker = action === "current" && buffer.hidden ? "grep" : action;
    element("#picker-name").textContent = {
      find: "Search Files", projects: "Projects", grep: "Search Text", current: "Current Buffer", help: "Help", buffers: "Buffers",
    }[picker];
    element("#result-title").textContent = picker === "help" ? "Results" :
      picker === "find" || picker === "projects" ? "Files" : "Matches";
    element("#preview-title").textContent = picker === "help" ? "Help Preview" : "Preview";
    element("#enter-action").textContent = picker === "help" ? "↵  reference" : "↵  open";
    input.value = "";
    // Keep the results visible until a touch user taps the search field.
    const touch = window.matchMedia("(pointer: coarse)").matches;
    dialog.autofocus = touch;
    if (!dialog.open) dialog.showModal();
    if (touch) dialog.focus();
    else input.focus();
    filterFiles();
  } else {
    const file = files.find(entry => entry.name === action);
    if (file) openFile(file);
  }
}

const commandForm = element("#ex");
const commandField = commandForm.querySelector("input");
if (!commandField) throw new Error("Missing command line.");
const commandInput = commandField;
const completions = element("#command-completions");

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

let suggestions: string[] = [];
let completionIndex = -1;

function clearCompletions() {
  suggestions = [];
  completionIndex = -1;
  completions.hidden = true;
  completions.replaceChildren();
  commandInput.setAttribute("aria-expanded", "false");
  commandInput.removeAttribute("aria-activedescendant");
}

function openCommandLine() {
  commandForm.hidden = false;
  commandInput.value = "";
  commandInput.focus();
}

function closeCommandLine() {
  clearCompletions();
  commandForm.hidden = true;
  // Release focus immediately so a quick second ":" reaches the editor.
  commandInput.blur();
}

function suggestCommands(showAll = false) {
  clearCompletions();
  const query = commandInput.value.trim().toLowerCase();
  if (!query && !showAll) return;

  suggestions = Array.from(commands.keys())
    .map(name => ({ name, score: fuzzyScore(name, query) }))
    .filter(match => match.score >= 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map(match => match.name);
  if (!suggestions.length) return;

  suggestions.forEach(name => {
    const option = document.createElement("button");
    option.type = "button";
    option.tabIndex = -1;
    option.id = `command-${name}`;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    const label = document.createElement("span");
    appendMatch(label, name, query);
    option.append(label);
    option.addEventListener("mousedown", event => event.preventDefault());
    option.addEventListener("click", () => {
      commandInput.value = name;
      commandInput.form?.requestSubmit();
    });
    completions.append(option);
  });
  completions.hidden = false;
  completions.scrollTop = 0;
  commandInput.setAttribute("aria-expanded", "true");
}

function cycleCompletion(step: number) {
  if (completions.hidden) suggestCommands(true);
  if (!suggestions.length) return;
  const previous = completionIndex;
  const last = suggestions.length - 1;
  completionIndex = previous < 0 ? (step > 0 ? 0 : last)
    : (previous + step + suggestions.length) % suggestions.length;
  completions.children[previous]?.setAttribute("aria-selected", "false");
  const option = completions.children[completionIndex];
  option.setAttribute("aria-selected", "true");
  commandInput.setAttribute("aria-activedescendant", option.id);
  commandInput.value = suggestions[completionIndex];
  option.scrollIntoView({ block: "nearest" });
}

commandForm.addEventListener("submit", event => {
  event.preventDefault();
  const command = commandInput.value.trim().toLowerCase();
  const execute = commands.get(command);
  closeCommandLine();
  if (execute) execute();
  else if (command) element("#pending").textContent = `Unknown command: ${command}. Try :help`;
});

commandInput.addEventListener("input", () => suggestCommands());
commandForm.addEventListener("focusout", event => {
  if (commandForm.hidden) return;
  if (!(event.relatedTarget instanceof Node) || !commandForm.contains(event.relatedTarget)) closeCommandLine();
});
commandInput.addEventListener("keydown", event => {
  event.stopPropagation();
  if (event.isComposing || event.metaKey || event.altKey) return;
  const key = event.ctrlKey ? `Ctrl-${event.key}` : event.key;
  if (key === "Escape") closeCommandLine();
  else if (key === "Tab") cycleCompletion(event.shiftKey ? -1 : 1);
  else if (key === "ArrowDown" || key === "Ctrl-n") cycleCompletion(1);
  else if (key === "ArrowUp" || key === "Ctrl-p") cycleCompletion(-1);
  else return;
  event.preventDefault();
});

input.addEventListener("input", filterFiles);
dialog.addEventListener("click", event => {
  if (event.target === dialog) dialog.close();
});
input.addEventListener("keydown", event => {
  const key = event.ctrlKey ? `Ctrl-${event.key}` : event.key;
  if (key === "Enter") choose(selected);
  else if (["ArrowDown", "Ctrl-n", "Ctrl-j"].includes(key)) highlight(selected + 1 < matches.length ? selected + 1 : 0);
  else if (["ArrowUp", "Ctrl-p", "Ctrl-k"].includes(key)) highlight(selected > 0 ? selected - 1 : matches.length - 1);
  else if (key === "Ctrl-d" || key === "Ctrl-u") {
    const preview = element("#preview");
    preview.scrollTop += preview.clientHeight * (key === "Ctrl-d" ? .5 : -.5);
  } else return;
  event.preventDefault();
  event.stopPropagation();
});

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-action]")) {
  button.addEventListener("click", () => run(button.dataset.action ?? ""));
}
buttons.forEach((button, i) => button.addEventListener("focus", () => {
  if (i !== cursor || !button.classList.contains("current")) moveCursor(i);
}));

document.addEventListener("keydown", event => {
  if (contactDialog.open || dialog.open || !commandForm.hidden || event.metaKey || event.altKey || event.isComposing) return;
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
  } else if (sequence === "gg") moveCursor(steps - 1);
  else if (key === "G") moveCursor(count ? count - 1 : Infinity);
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
  } else if (!buffer.hidden && key === "y") {
    if (previous === "y") void visual.yank();
    else showKeys("y");
  } else if (sequence === "g") showKeys(sequence);
  else if (sequence === "gt") cycleTab(1);
  else if (sequence === "gT") cycleTab(-1);
  else if (key === ":") openCommandLine();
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
  if (dialog.open) dialog.close();
  closeCommandLine();
  if (hash === "contact" || hash === "contact.json") {
    if (!contactDialog.open) run("contact");
    return;
  }
  if (contactDialog.open) contactDialog.close();
  if (file) openFile(file);
  else run("home");
}

window.addEventListener("popstate", restoreLocation);
if (location.hash) restoreLocation();
