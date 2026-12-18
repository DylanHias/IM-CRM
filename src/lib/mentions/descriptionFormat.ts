import { plainTextToEditorHtml } from '@/lib/mentions/mentionText';

export type DescriptionMode = 'plain' | 'rich';

const HAS_TAG = /<\/?[a-z][^>]*>/i;
const BLOCKS = 'p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre, tr';

function richToPlain(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  doc.querySelectorAll(BLOCKS).forEach((el) => el.append('\n'));
  return (doc.body.textContent ?? '').replace(/\n$/, '');
}

/** Converts a description to the format of the editor that will show it; text already in that format is untouched. */
export function descriptionForMode(text: string, mode: DescriptionMode): string {
  const isHtml = HAS_TAG.test(text);
  if (mode === 'rich') return isHtml ? text : plainTextToEditorHtml(text, []);
  return isHtml ? richToPlain(text) : text;
}

/** How the read-only views show a stored description. */
export function viewDescription(type: string, text: string): { text: string; mode: DescriptionMode } {
  if (type === 'call' && !HAS_TAG.test(text)) return { text, mode: 'plain' };
  return { text: descriptionForMode(text, 'rich'), mode: 'rich' };
}
