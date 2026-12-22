type Point = { line: number; column: number };
type VisualMode = "character" | "line";
type Anchor = Point & { mode: VisualMode };

function precedes(a: Point, b: Point) {
  return a.line < b.line || (a.line === b.line && a.column < b.column);
}

// A code line can span several syntax tokens. Ignore the hidden Markdown copy.
function boundary(content: Element, offset: number) {
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const length = node.textContent?.length ?? 0;
    if (offset < length) return { node, offset };
    offset -= length;
  }
  return { node: content, offset: content.childNodes.length };
}

/** Track an inclusive Vim selection in the visible text of the current portfolio file. */
export function createBufferSelection(buffer: HTMLElement, status: HTMLElement) {
  let anchor: Anchor | undefined;
  let rows: HTMLLIElement[] = [];
  let contents: Element[] = [];
  let lines: string[] = [];
  let head: Point = { line: 0, column: 0 };
  let preferredColumn = 0;

  let flashTimer = 0;
  let messageTimer = 0;

  function clearFlash() {
    clearTimeout(flashTimer);
    CSS.highlights?.delete("yank");
    for (const row of buffer.querySelectorAll(".yanked")) row.classList.remove("yanked");
  }

  function reset() {
    clearTimeout(messageTimer);
    clearFlash();
    if (anchor) window.getSelection()?.removeAllRanges();
    anchor = undefined;
    status.textContent = "";
    status.removeAttribute("data-selecting");
    for (const row of rows) row.classList.remove("selected-line");
  }

  function load(column: number) {
    reset();
    rows = Array.from(buffer.querySelectorAll("li"));
    contents = rows.map(row => (buffer.classList.contains("raw") ? row.firstElementChild : row.lastElementChild) ?? row);
    lines = contents.map((content, i) => rows[i].dataset.source === "" ? "" : content.textContent ?? "");
    preferredColumn = column;
  }

  function limits(origin: Anchor) {
    const [start, end] = precedes(head, origin) ? [head, origin] : [origin, head];
    const whole = origin.mode === "line";
    return {
      first: start.line,
      last: end.line,
      from: whole ? 0 : start.column,
      to: whole ? lines[end.line].length : end.column + 1,
    };
  }

  function draw(line: number) {
    const column = Math.max(0, Math.min(preferredColumn, lines[line].length - 1));
    head = { line, column };
    const row = rows[line];
    const point = boundary(contents[line], column);
    const caret = document.createRange();
    caret.setStart(point.node, point.offset);
    caret.collapse(true);
    const box = caret.getClientRects()[0];
    const bounds = row.getBoundingClientRect();
    row.style.setProperty("--caret-left", box ? `${box.left - bounds.left}px` : "var(--gutter)");
    row.style.setProperty("--caret-top", box ? `${box.top - bounds.top}px` : "0px");
    if (!anchor) return column;

    const { first, last, from, to } = limits(anchor);
    const whole = anchor.mode === "line";
    rows.forEach((item, i) => item.classList.toggle("selected-line", whole && first <= i && i <= last));
    const start = boundary(contents[first], from);
    const end = boundary(contents[last], to);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    status.dataset.selecting = "";
    status.textContent = whole ? "-- VISUAL LINE --" : "-- VISUAL --";
    return column;
  }

  function toggle(mode: VisualMode) {
    if (anchor?.mode === mode) reset();
    else {
      clearTimeout(messageTimer);
      clearFlash();
      anchor = { ...(anchor ?? head), mode };
    }
  }

  function placeAt(row: HTMLLIElement, x: number, y: number) {
    const line = rows.indexOf(row);
    const content = contents[line];
    const caret = document.caretPositionFromPoint?.(x, y);
    preferredColumn = 0;
    if (caret && content.contains(caret.offsetNode)) {
      // Count across token boundaries, excluding hidden Markdown and the gutter.
      const prefix = document.createRange();
      prefix.selectNodeContents(content);
      prefix.setEnd(caret.offsetNode, caret.offset);
      const rect = caret.getClientRect();
      const afterCharacter = rect && x < rect.left && y >= rect.top && y <= rect.bottom;
      preferredColumn = Math.max(0, prefix.toString().length - (afterCharacter ? 1 : 0));
    }
    return line;
  }

  function horizontal(key: string, count: number) {
    if (key === "0" || key === "Home") preferredColumn = 0;
    else if (key === "$" || key === "End") preferredColumn = Infinity;
    else preferredColumn = head.column + (key === "l" || key === "ArrowRight" ? count : -count);
    preferredColumn = Math.max(0, Math.min(preferredColumn, lines[head.line].length - 1));
  }

  function word(key: string, count: number) {
    const backwards = key === "b";
    for (let line = head.line; line >= 0 && line < lines.length; line += backwards ? -1 : 1) {
      const words = Array.from(lines[line].matchAll(/\w+|[^\s\w]+/g));
      for (const token of backwards ? words.reverse() : words) {
        const column = token.index + (key === "e" ? token[0].length - 1 : 0);
        const target = { line, column };
        if (backwards ? precedes(target, head) : precedes(head, target)) {
          if (--count > 0) continue;
          preferredColumn = column;
          return line;
        }
      }
    }
    preferredColumn = backwards ? 0 : Infinity;
    return backwards ? 0 : lines.length - 1;
  }

  function swapEnds() {
    if (!anchor) return head.line;
    const previous = anchor;
    anchor = { ...head, mode: previous.mode };
    preferredColumn = previous.column;
    return previous.line;
  }

  // Use the same DOM range for selection and feedback, including wrapped code tokens.
  function flashYank(first: number, last: number) {
    const range = window.getSelection()?.rangeCount ? window.getSelection()?.getRangeAt(0).cloneRange() : null;
    reset();
    if (range && !range.collapsed && typeof Highlight !== "undefined" && CSS.highlights) {
      CSS.highlights.set("yank", new Highlight(range));
    } else {
      for (const row of rows.slice(first, last + 1)) row.classList.add("yanked");
    }
    flashTimer = window.setTimeout(clearFlash, 220);
    status.textContent = last === first ? "Copied" : `${last - first + 1} lines copied`;
    messageTimer = window.setTimeout(() => { status.textContent = ""; }, 1200);
  }

  async function yank() {
    if (!anchor) {
      toggle("line");
      draw(head.line);
    }
    const origin = anchor;
    if (!origin) return;
    const position = head;
    const { first, last, from, to } = limits(origin);
    const text = lines.slice(first, last + 1).map((line, i) =>
      line.slice(i === 0 ? from : 0, i === last - first ? to : undefined)
    ).join("\n") + (origin.mode === "line" ? "\n" : "");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (origin === anchor && position === head) {
        status.removeAttribute("data-selecting");
        status.textContent = "Copy blocked. Use Ctrl+C or ⌘C.";
      }
      return;
    }
    if (origin === anchor && position === head) flashYank(first, last);
  }

  new ResizeObserver(() => {
    if (!buffer.hidden && rows.length) draw(head.line);
  }).observe(buffer);
  buffer.addEventListener("pointerdown", reset);

  return {
    get active() { return anchor !== undefined; },
    get column() { return head.column; },
    load, draw, reset, toggle, placeAt, horizontal, word, swapEnds, yank,
  };
}
