'use client';

import { createElement, Fragment, useMemo, type ReactNode } from 'react';
import { useColleagues } from '@/hooks/useColleagues';
import { splitMentions, type MentionColleague } from '@/lib/mentions/mentionText';
import { MentionPill } from './MentionPill';

const KEEP = new Set(
  ('a b blockquote br caption code col colgroup dd del div dl dt em h1 h2 h3 h4 h5 h6 hr i img ins li ol p pre ' +
    's span strike strong sub sup table tbody td tfoot th thead tr u ul').split(' '),
);
const DROP = new Set('script style title template noscript iframe object textarea select'.split(' '));
// React warns about whitespace text directly inside these
const NO_TEXT = new Set('table thead tbody tfoot tr colgroup'.split(' '));

const safeUrl = (el: Element, attr: string, allowed: RegExp) => {
  const url = el.getAttribute(attr)?.trim();
  return url && allowed.test(url) ? url : undefined;
};

const integer = (el: Element, attr: string) => {
  const value = parseInt(el.getAttribute(attr) ?? '', 10);
  return Number.isNaN(value) ? undefined : value;
};

/** Only the attributes listed here survive; everything else (handlers, style, class) is dropped. */
function safeProps(el: Element, tag: string): Record<string, unknown> {
  switch (tag) {
    case 'a':
      return { href: safeUrl(el, 'href', /^(https?:|mailto:|tel:)/i), target: '_blank', rel: 'noopener noreferrer' };
    case 'img':
      return { alt: el.getAttribute('alt') ?? '', width: integer(el, 'width'), height: integer(el, 'height') };
    case 'ol':
      return { start: integer(el, 'start') };
    case 'td':
    case 'th':
      return { colSpan: integer(el, 'colspan'), rowSpan: integer(el, 'rowspan') };
    default:
      return {};
  }
}

const renderText = (text: string, colleagues: MentionColleague[]): ReactNode[] =>
  splitMentions(text, colleagues).map((s, i) =>
    s.kind === 'text' ? s.text : <MentionPill key={i} name={s.colleague.name} photo={s.colleague.photo} />,
  );

/** Allowlist sanitiser: rebuilds stored html as React elements, unknown tags keep only their content. */
function renderNodes(parent: Node, colleagues: MentionColleague[]): ReactNode[] {
  return Array.from(parent.childNodes).map((node, key) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (!text.trim() && NO_TEXT.has(parent.nodeName.toLowerCase())) return null;
      return <Fragment key={key}>{renderText(text, colleagues)}</Fragment>;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const el = node as Element;
    const tag = el.localName;
    if (DROP.has(tag)) return null;
    if (tag === 'img') {
      const src = safeUrl(el, 'src', /^(https?:|data:image\/)/i);
      return src ? createElement('img', { ...safeProps(el, tag), key, src }) : null;
    }
    const children = renderNodes(el, colleagues);
    if (!KEEP.has(tag)) return <Fragment key={key}>{children}</Fragment>;
    return createElement(tag, { ...safeProps(el, tag), key }, children.length > 0 ? children : undefined);
  });
}

/** Read-only text or stored html with colleague names shown as pills. */
export function MentionText({ text, mode }: { text: string; mode: 'plain' | 'rich' }) {
  const { colleagues } = useColleagues();
  const content = useMemo(
    () =>
      mode === 'plain'
        ? renderText(text, colleagues)
        : renderNodes(new DOMParser().parseFromString(text, 'text/html').body, colleagues),
    [text, mode, colleagues],
  );
  return mode === 'plain' ? <span className="whitespace-pre-wrap">{content}</span> : <>{content}</>;
}
