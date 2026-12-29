/** Rank contiguous matches higher while allowing abbreviations such as mxsh. */
export function fuzzyScore(name: string, query: string) {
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

/** Mark the matching subsequence without changing the label’s casing. */
export function appendMatch(target: HTMLElement, label: string, query: string) {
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
