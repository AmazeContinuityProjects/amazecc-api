/**
 * Shared helpers for reading VTOP HTML with Parsec.
 *
 * Parsec's API is DOM-shaped (Document/Node with select(), textContent,
 * getAttribute, parentNode, ...). These helpers cover the cheerio idioms this
 * codebase used most, so parsers read the same way without a cheerio shim.
 */
import { parse, type Document, type Node } from "parsec-web";

export type Container = Document | Node;

export function loadHtml(html: string): Document {
  return parse(html);
}

export function isElement(node: Node | undefined): node is Node {
  return node?.nodeType === 1;
}

/** Trimmed text of a node and its descendants, or "" for a miss. */
export function text(node: Node | undefined): string {
  return node ? node.textContent.trim() : "";
}

/** Trimmed text with runs of whitespace collapsed to one space. */
export function collapse(node: Node | undefined): string {
  return text(node).replace(/\s+/g, " ");
}

export function attr(node: Node | undefined, name: string): string | undefined {
  return node?.getAttribute(name);
}

export function select(container: Container, selector: string): Node[] {
  return container.select(selector);
}

export function selectFirst(container: Container, selector: string): Node | undefined {
  return container.selectFirst(selector);
}

export function selectText(container: Container, selector: string): string {
  return text(selectFirst(container, selector));
}

/** Closest ancestor-or-self matching the selector, like cheerio's closest(). */
export function closest(node: Node, selector: string): Node | undefined {
  let current: Node | undefined = node;
  while (current) {
    if (current.matches(selector)) return current;
    current = current.parentNode;
  }
  return undefined;
}

/** Next sibling element (skips text and comment nodes), like cheerio's next(). */
export function nextElement(node: Node): Node | undefined {
  let sibling = node.nextSibling;
  while (sibling && sibling.nodeType !== 1) sibling = sibling.nextSibling;
  return sibling;
}

/** Value of a <select>, like jQuery's .val(): selected option, else first option. */
export function selectValue(selectElement: Node): string {
  const options = selectElement.select("option");
  const chosen = options.find((o) => o.hasAttribute("selected")) ?? options[0];
  return chosen?.getAttribute("value") ?? "";
}
