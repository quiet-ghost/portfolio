import { element } from "./editorDom";
import { appendMatch, fuzzyScore } from "./fuzzyMatch";

/** A virtual portfolio file shares one template between previews and open tabs. */
export type PortfolioFile = {
  name: string;
  template: HTMLTemplateElement;
  lines: string[];
};

type Picker = "find" | "projects" | "grep" | "current" | "help" | "buffers";
type Match = { file: PortfolioFile; line: number; label: string; textOffset?: number };

/** Each picker session searches a snapshot of the files visible when it opened. */
export function bindFilePicker(openFile: (file: PortfolioFile, line?: number) => void) {
  const dialog = element("#file-picker", HTMLDialogElement);
  const input = element("#file-picker input", HTMLInputElement);

  let files: PortfolioFile[] = [];
  let picker: Picker = "find";
  let matches: Match[] = [];
  let selected = 0;

  function open(mode: Picker, candidates: PortfolioFile[]) {
    picker = mode;
    files = candidates;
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
      return files.flatMap(file => file.lines.flatMap((text, line) => {
        const start = text.toLowerCase().indexOf(query);
        if (start < 0) return [];
        const prefix = `${file.name}:${line + 1}: `;
        return [{ file, line, label: prefix + text, textOffset: prefix.length + start }];
      }));
    }
    return files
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
      open("help", files);
      return;
    }
    dialog.close();
    const jump = picker === "help" || match.textOffset !== undefined;
    openFile(match.file, jump ? match.line : undefined);
  }

  function filterFiles() {
    const query = input.value.trim().toLowerCase();
    matches = searchFiles(query).reverse();
    const results = element("#results");
    results.textContent = matches.length ? "" : "No matches";
    const total = picker === "grep" && query ? matches.length : searchFiles("").length;
    element("output").textContent = `${matches.length} / ${total}`;
    matches.forEach(({ label, textOffset }, i) => {
      const button = document.createElement("button");
      button.id = `result-${i}`;
      button.setAttribute("role", "option");
      button.tabIndex = -1;
      if (picker === "find" || picker === "projects" || picker === "buffers") {
        button.className = `file ${label.split(".").pop()}`;
      }
      if (textOffset === undefined || !query) {
        appendMatch(button, label, query);
      } else {
        const mark = document.createElement("mark");
        mark.textContent = label.slice(textOffset, textOffset + query.length);
        button.append(label.slice(0, textOffset), mark, label.slice(textOffset + query.length));
      }
      button.onclick = () => choose(i);
      results.append(button);
    });
    highlight(matches.length - 1);
  }

  input.addEventListener("input", filterFiles);
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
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

  return {
    get active() { return dialog.open; },
    open,
    close() { dialog.close(); },
  };
}
