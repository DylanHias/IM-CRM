'use client';

import { createContext, useContext } from 'react';
import { Mention, type MentionNodeAttrs, type MentionOptions } from '@tiptap/extension-mention';
import { PluginKey } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type Editor, type ReactNodeViewProps } from '@tiptap/react';
import { mentionToText, splitMentions, type MentionColleague } from '@/lib/mentions/mentionText';
import { MentionPill } from './MentionPill';

type Suggestion = MentionOptions<unknown, MentionNodeAttrs>['suggestion'];
type FindMatch = NonNullable<Suggestion['findSuggestionMatch']>;
type Renderer = ReturnType<NonNullable<Suggestion['render']>>;
export type SuggestionProps = Parameters<NonNullable<Renderer['onStart']>>[0];

const suggestionKey = new PluginKey('mentionSuggestion');

/** Colleagues for the pills inside an editor, so they can show photos. */
export const ColleaguesContext = createContext<MentionColleague[]>([]);

function MentionNodeView({ node }: ReactNodeViewProps) {
  const { id, label } = node.attrs as MentionNodeAttrs;
  const photo = useContext(ColleaguesContext).find((c) => c.id === id)?.photo ?? null;
  return (
    <NodeViewWrapper as="span">
      <MentionPill name={label ?? ''} photo={photo} />
    </NodeViewWrapper>
  );
}

/**
 * Accepts the same characters before `@` as `splitMentions`. The stock matcher starts at the
 * first `@` of the line when spaces are allowed, so an e-mail address earlier on blocks it.
 */
const findSuggestionMatch: FindMatch = ({ $position }) => {
  const before = $position.nodeBefore?.text;
  const match = before && /(?:^|[\s([{"'])@([^@]*)$/.exec(before);
  if (!match) return null;
  const text = `@${match[1]}`;
  const from = $position.pos - text.length;
  // glued to a pill, the saved text would not be recognised as a second mention
  if ($position.doc.resolve(from).nodeBefore?.type.name === Mention.name) return null;
  return { range: { from, to: $position.pos }, query: match[1], text };
};

interface SuggestionHandlers {
  shouldShow: (query: string) => boolean;
  onChange: (props: SuggestionProps | null) => void;
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export function createMentionExtension({ shouldShow, onChange, onKeyDown }: SuggestionHandlers) {
  // start/update arrive a tick late, the menu may have been closed in between
  const show = (props: SuggestionProps) => {
    if (suggestionKey.getState(props.editor.state)?.active) onChange(props);
  };
  return Mention.extend({
    addNodeView() {
      return ReactNodeViewRenderer(MentionNodeView, { as: 'span' });
    },
    renderText({ node, parent, index }) {
      const before = index > 0 ? parent.child(index - 1) : null;
      const after = index + 1 < parent.childCount ? parent.child(index + 1) : null;
      return mentionToText(
        node.attrs.label,
        before?.type === node.type ? `@${before.attrs.label}` : (before?.text ?? ''),
        after?.text ?? '',
      );
    },
  }).configure({
    deleteTriggerWithBackspace: true,
    suggestion: {
      pluginKey: suggestionKey,
      allowSpaces: true,
      findSuggestionMatch,
      shouldShow: ({ query }) => shouldShow(query),
      render: () => ({
        onStart: show,
        onUpdate: show,
        onExit: () => onChange(null),
        onKeyDown: ({ event }) => onKeyDown(event),
      }),
    },
  });
}

export function closeSuggestion({ view }: Editor) {
  view.dispatch(view.state.tr.setMeta(suggestionKey, { exit: true }));
}

interface Chunk {
  text: string;
  /** Where each stretch of `text` lives in the document: one character per document position. */
  parts: { start: number; pos: number; length: number }[];
}

/**
 * Turns names in the document into pills: no update event, no undo step, caret stays put.
 * Rich text is matched per text node, like the saved html and the read-only view. Plain text
 * is one chunk, so a name may wrap over a paragraph break.
 */
export function pillifyNames(editor: Editor, colleagues: MentionColleague[], mode: 'plain' | 'rich') {
  const { tr, doc, schema } = editor.state;
  const mention = schema.nodes[Mention.name];
  const chunks: Chunk[] = [];
  const plain: Chunk = { text: '', parts: [] };
  doc.descendants((node, pos, parent) => {
    if (mode === 'rich' && node.isText && node.text && parent?.type.contentMatch.matchType(mention)) {
      chunks.push({ text: node.text, parts: [{ start: 0, pos, length: node.text.length }] });
    } else if (mode === 'plain' && node.isTextblock && node.type.contentMatch.matchType(mention)) {
      // a pill counts as one character, like in the document
      const text = node.textBetween(0, node.content.size, undefined, '\uFFFC');
      plain.parts.push({ start: plain.text.length, pos: pos + 1, length: text.length });
      plain.text += `${text}\n`;
      return false;
    }
  });
  if (mode === 'plain') chunks.push(plain);

  const found: { from: number; to: number; id: string; name: string }[] = [];
  for (const { text, parts } of chunks) {
    const position = (offset: number, atEnd: boolean) => {
      const part = parts.find((p) => (atEnd ? offset > p.start : offset >= p.start) && offset <= p.start + p.length);
      return part ? part.pos + offset - part.start : null;
    };
    let offset = 0;
    for (const segment of splitMentions(text, colleagues)) {
      const length = segment.kind === 'text' ? segment.text.length : segment.matched.length;
      if (segment.kind === 'mention') {
        const from = position(offset, false);
        const to = position(offset + length, true);
        if (from !== null && to !== null) found.push({ from, to, id: segment.colleague.id, name: segment.colleague.name });
      }
      offset += length;
    }
  }
  // last first, so earlier positions stay valid
  for (const { from, to, id, name } of found.reverse()) {
    tr.replaceWith(from, to, mention.create({ id, label: name }, null, doc.resolve(from).nodeAfter?.marks));
  }
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('preventUpdate', true).setMeta('addToHistory', false));
}
