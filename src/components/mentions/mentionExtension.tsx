'use client';

import { createContext, useContext } from 'react';
import { Mention, type MentionNodeAttrs, type MentionOptions } from '@tiptap/extension-mention';
import { PluginKey } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type Editor, type ReactNodeViewProps } from '@tiptap/react';
import { splitMentions, type MentionColleague } from '@/lib/mentions/mentionText';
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
  }).configure({
    deleteTriggerWithBackspace: true,
    renderText: ({ node }) => `@${node.attrs.label}`,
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

/** Turns names in the document into pills: no update event, no undo step, caret stays put. */
export function pillifyNames(editor: Editor, colleagues: MentionColleague[]) {
  const { tr, doc, schema } = editor.state;
  const mention = schema.nodes[Mention.name];
  doc.descendants((node, pos, parent) => {
    if (!node.text || !parent?.type.contentMatch.matchType(mention)) return;
    let from = pos;
    for (const segment of splitMentions(node.text, colleagues)) {
      if (segment.kind === 'text') {
        from += segment.text.length;
        continue;
      }
      const { id, name } = segment.colleague;
      const to = from + segment.matched.length;
      tr.replaceWith(tr.mapping.map(from), tr.mapping.map(to), mention.create({ id, label: name }, null, node.marks));
      from = to;
    }
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('preventUpdate', true).setMeta('addToHistory', false));
}
