import { plainTextToEditorHtml, startFits } from '@/lib/mentions/mentionText';
import { htmlIsEmpty } from '@/lib/utils/htmlUtils';

export type DescriptionMode = 'plain' | 'rich';

export const modeForType = (type: string): DescriptionMode => (type === 'call' ? 'plain' : 'rich');

// Elements that only html has; "<tom@x.be>" or "a<b and c>d" must not match.
const STRUCTURAL_TAG =
  /<(?:p|div|br|span|ul|ol|li|h[1-6]|table|thead|tbody|tfoot|tr|td|th|caption|blockquote|pre|hr|img|html|body|font|style|script)(?=[\s/>])[^>]*>/i;
// Formatting tags double as plain-text look-alikes ("use <b> here"), so they need their closing tag too.
const FORMATTING_TAGS = ['a', 'b', 'i', 'u', 's', 'em', 'strong', 'code', 'del', 'ins', 'sub', 'sup', 'strike'];
const FORMATTING_PAIRS = FORMATTING_TAGS.map((t) => ({
  open: new RegExp(`<${t}(?=[\\s/>])[^>]*>`, 'i'),
  close: new RegExp(`</${t}\\s*>`, 'i'),
}));

function looksLikeHtml(text: string): boolean {
  // a tag needs its ">" ("budget <p and more" has none); cutting here also keeps the patterns linear
  const closed = text.slice(0, text.lastIndexOf('>') + 1);
  return STRUCTURAL_TAG.test(closed) || FORMATTING_PAIRS.some(({ open, close }) => open.test(closed) && close.test(closed));
}

const BLOCKS = new Set('p div li ul ol h1 h2 h3 h4 h5 h6 blockquote pre tr table thead tbody tfoot'.split(' '));
const BLOCK_SELECTOR = Array.from(BLOCKS).join(',');
// The capital keeps the address in "<b>tom</b>@x.be" whole.
const TAG_LIKE = new RegExp('^@\\p{Lu}', 'u');
const SKIP = new Set('style script template title'.split(' '));

export const parseBody = (html: string): HTMLElement => new DOMParser().parseFromString(html, 'text/html').body;

/** Html to text: one line per block, `<br>` inside a line, empty paragraphs as blank lines. */
export const richToPlain = (html: string): string => bodyToPlain(parseBody(html));

export function bodyToPlain(body: HTMLElement): string {
  const lines: string[] = [];
  let cur: string | null = null;
  const flush = () => {
    if (cur !== null) lines.push(cur);
    cur = null;
  };
  const walk = (parent: Node) => {
    parent.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent ?? '').replace(/\u00a0/g, ' ');
        // formatting whitespace between blocks is not content
        if (cur === null && /^\s*$/.test(text) && /\n/.test(text)) return;
        // a tag next to formatted text loses its boundary here
        const glued = TAG_LIKE.test(text) && !startFits.test(cur ?? '');
        cur = (cur ?? '') + (glued ? ' ' : '') + text;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as Element;
      const tag = el.localName;
      if (SKIP.has(tag)) return;
      if (tag === 'br') {
        if (!el.classList.contains('ProseMirror-trailingBreak')) cur = (cur ?? '') + '\n';
        return;
      }
      if (tag === 'td' || tag === 'th') {
        if (cur) cur += '\t';
        walk(el);
        return;
      }
      if (!BLOCKS.has(tag)) {
        walk(el);
        return;
      }
      flush();
      if (el.querySelector(BLOCK_SELECTOR)) {
        walk(el);
        flush();
      } else {
        cur = '';
        walk(el);
        flush();
      }
    });
  };
  walk(body);
  flush();
  return lines.join('\n');
}

/** Converts between the editors' formats when the source format is known (a type switch). */
export function convertDescription(text: string, from: DescriptionMode, to: DescriptionMode): string {
  if (from === to) return text;
  return to === 'rich' ? plainTextToEditorHtml(text, []) : richToPlain(text);
}

/** For a stored value of unknown format: the text as the editor of `mode` should open it. */
export function descriptionForMode(text: string, mode: DescriptionMode): string {
  return convertDescription(text, looksLikeHtml(text) ? 'rich' : 'plain', mode);
}

export function descriptionIsEmpty(text: string, mode: DescriptionMode): boolean {
  return mode === 'plain' ? text.trim() === '' : htmlIsEmpty(text);
}

/** Saving an untouched description keeps the stored text, whatever format the editor showed it in. */
export function descriptionToSave(
  original: string | null,
  opened: string,
  current: string,
  mode: DescriptionMode,
): string | null {
  if (current === opened) return original;
  return descriptionIsEmpty(current, mode) ? null : current;
}

/** How the read-only views show a stored description. */
export function viewDescription(type: string, text: string): { text: string; mode: DescriptionMode } {
  if (type === 'call' && !looksLikeHtml(text)) return { text, mode: 'plain' };
  return { text: descriptionForMode(text, 'rich'), mode: 'rich' };
}
