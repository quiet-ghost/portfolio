/** Resolve a required editor element at startup or fail with its selector. */
export function element(selector: string): HTMLElement;
export function element<T extends HTMLElement>(selector: string, type: new () => T): T;
export function element(selector: string, type: new () => HTMLElement = HTMLElement) {
  const node = document.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`Missing portfolio element: ${selector}`);
  return node;
}
