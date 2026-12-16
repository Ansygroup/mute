import { parse, type DefaultTreeAdapterMap } from 'parse5';

/**
 * A page's readable text, from the markup alone.
 *
 * The free tier declares no tools and one call a turn, so a page the model can only open through
 * a tool is a page it cannot read at all (measured 2026-12-16: the reply asked for a web-access
 * provider key). The reading happens before the request, so it has to work without a browser, a
 * provider, or a key: this is the markup the fetch already returned, and nothing else.
 *
 * The rules are the small, explainable part of readability rather than all of it: drop what is
 * never page text, keep the block boundaries so paragraphs stay apart, and prefer the article
 * over the page around it when the markup names one.
 */

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
type TextNode = DefaultTreeAdapterMap['textNode'];

/** Elements whose text is never the page. */
const dropped = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'canvas',
  'iframe',
  'object',
  'embed',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  'button',
  'select',
  'option',
  'textarea',
  'label',
]);

/** Elements that end a line before and after them, so paragraphs do not run together. */
const blocks = new Set([
  'address',
  'article',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function isText(node: Node): node is TextNode {
  return node.nodeName === '#text' && 'value' in node;
}

function walk(node: Node, out: string[]): void {
  if (isText(node)) {
    out.push(node.value);
    return;
  }
  if (!('childNodes' in node)) return;
  if (isElement(node)) {
    if (dropped.has(node.tagName)) return;
    if (node.tagName === 'br') {
      out.push('\n');
      return;
    }
    const block = blocks.has(node.tagName);
    if (block) out.push('\n');
    for (const child of node.childNodes) walk(child, out);
    if (block) out.push('\n');
    return;
  }
  for (const child of node.childNodes) walk(child, out);
}

function textOf(node: Node): string {
  const out: string[] = [];
  walk(node, out);
  return out.join('');
}

/** The page's own text, with its whitespace settled and empty lines gone. */
export function cleanPageText(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

function find(node: Node, match: (element: Element) => boolean): Element | undefined {
  if (isElement(node) && match(node)) return node;
  if (!('childNodes' in node)) return undefined;
  for (const child of node.childNodes) {
    const found = find(child, match);
    if (found) return found;
  }
  return undefined;
}

const roleMain = (element: Element) =>
  element.attrs.some((attr) => attr.name === 'role' && attr.value === 'main');

/**
 * A page's title and text.
 *
 * The article is preferred over the page around it: measured on a fixture with a nav and a footer,
 * walking the whole body put "Sign in" and a copyright line into the text, and an article that
 * names itself does not have them.
 */
export function htmlText(html: string, limit = 40_000): { title?: string; text: string } {
  const document = parse(html);
  const titleElement = find(document, (element) => element.tagName === 'title');
  const title = titleElement ? cleanPageText(textOf(titleElement)).split('\n')[0] : undefined;
  const root =
    find(document, (element) => element.tagName === 'article') ??
    find(document, (element) => element.tagName === 'main') ??
    find(document, roleMain) ??
    find(document, (element) => element.tagName === 'body') ??
    document;
  const text = cleanPageText(textOf(root));
  return {
    ...(title ? { title: title.slice(0, 300) } : {}),
    text: text.slice(0, limit),
  };
}
