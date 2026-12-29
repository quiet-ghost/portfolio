import { element } from "./editorDom";
import { appendMatch, fuzzyScore } from "./fuzzyMatch";

/** Bind the command line once, using the same registry for completion and execution. */
export function bindCommandLine(commands: ReadonlyMap<string, () => void>) {
  const commandForm = element("#ex", HTMLFormElement);
  const commandInput = element("#ex input", HTMLInputElement);
  const completions = element("#command-completions");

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

  function openCommandLine(showAll = false) {
    commandForm.hidden = false;
    commandInput.value = "";
    commandInput.focus();
    if (showAll) suggestCommands(true);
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
        commandForm.requestSubmit();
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

  return {
    get active() { return !commandForm.hidden; },
    open: openCommandLine,
    close: closeCommandLine,
  };
}
