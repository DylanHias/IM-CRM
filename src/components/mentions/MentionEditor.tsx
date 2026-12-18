'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createDocument, EditorContent, useEditor, type Editor } from '@tiptap/react';
import { Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import { useColleagues } from '@/hooks/useColleagues';
import {
  editorHtmlToRichHtml,
  filterColleagues,
  plainTextToEditorHtml,
  richHtmlToEditorHtml,
} from '@/lib/mentions/mentionText';
import { cn } from '@/lib/utils';
import {
  closeSuggestion,
  ColleaguesContext,
  createMentionExtension,
  pillifyNames,
  type SuggestionProps,
} from './mentionExtension';
import { MentionMenu, mentionOptionId } from './MentionMenu';
import { RichTextToolbar } from './RichTextToolbar';

type Mode = 'plain' | 'rich';

interface MentionEditorProps {
  value: string;
  onChange: (value: string) => void;
  mode: Mode;
  placeholder?: string;
  className?: string;
  editorClassName?: string;
  autoFocus?: boolean;
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

interface MenuState {
  props: SuggestionProps;
  index: number;
}

const FRAME: Record<Mode, string> = {
  rich: 'flex flex-col rounded-md border border-input bg-background overflow-hidden focus-within:ring-1 focus-within:ring-ring focus-within:border-ring',
  // same look as ui/textarea
  plain:
    'flex w-full flex-col overflow-y-auto rounded-md border border-input bg-card text-sm ring-offset-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2',
};

const EDITABLE: Record<Mode, string> = {
  rich: 'prose prose-sm dark:prose-invert max-w-none focus:outline-none px-3 py-2 min-h-[160px] [&_p]:my-1 [&_h1]:my-2 [&_h2]:my-2 [&_h3]:my-2 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0',
  plain: 'flex-1 min-h-[78px] px-3 py-2 focus:outline-none',
};

const starterKit = {
  rich: StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
  plain: StarterKit.configure({
    blockquote: false,
    bold: false,
    bulletList: false,
    code: false,
    codeBlock: false,
    heading: false,
    horizontalRule: false,
    italic: false,
    link: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    strike: false,
    trailingNode: false,
    underline: false,
  }),
};

const PARSE_OPTIONS = { plain: { preserveWhitespace: 'full' }, rich: {} } as const;

const serialize = (editor: Editor, mode: Mode) =>
  mode === 'plain' ? editor.getText({ blockSeparator: '\n' }) : editorHtmlToRichHtml(editor.getHTML());

/** Pastes the clipboard's text version, keeping every line and space. */
function pastePlainText(view: EditorView, event: ClipboardEvent): boolean {
  const text = event.clipboardData?.getData('text/plain');
  if (!text) return false;
  const doc = createDocument(plainTextToEditorHtml(text, []), view.state.schema, PARSE_OPTIONS.plain);
  view.dispatch(view.state.tr.replaceSelection(new Slice(doc.content, 1, 1)).scrollIntoView());
  return true;
}

export function MentionEditor({
  value,
  onChange,
  mode,
  placeholder,
  className,
  editorClassName,
  autoFocus,
  id,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledby,
}: MentionEditorProps) {
  const { colleagues, loading } = useColleagues();
  const listId = useId();
  const [menu, setMenuState] = useState<MenuState | null>(null);
  const [blurred, setBlurred] = useState(false);

  // The extension is created once and handles keys between renders, so it reads refs.
  const colleaguesRef = useRef(colleagues);
  colleaguesRef.current = colleagues;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const menuRef = useRef<MenuState | null>(null);
  const setMenu = (next: MenuState | null) => {
    menuRef.current = next;
    setMenuState(next);
  };

  const matches = (query: string) => filterColleagues(colleaguesRef.current, query);

  const handleMenuKey = (event: KeyboardEvent): boolean => {
    const current = menuRef.current;
    if (!current || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
    const items = matches(current.props.query);
    if (items.length === 0) return false;
    const index = Math.min(current.index, items.length - 1);
    switch (event.key) {
      case 'ArrowDown':
        setMenu({ ...current, index: (index + 1) % items.length });
        return true;
      case 'ArrowUp':
        setMenu({ ...current, index: (index - 1 + items.length) % items.length });
        return true;
      case 'Enter':
      case 'Tab':
        current.props.command({ id: items[index].id, label: items[index].name });
        return true;
      default:
        return false;
    }
  };

  const [extensions] = useState(() => [
    starterKit[mode],
    createMentionExtension({
      // without this, any "@x ..." sentence would keep the menu open
      shouldShow: (query) => !/\s/.test(query) || loadingRef.current || matches(query).length > 0,
      onChange: (props) => setMenu(props && { props, index: 0 }),
      onKeyDown: handleMenuKey,
    }),
  ]);

  const toEditorHtml = () =>
    mode === 'plain' ? plainTextToEditorHtml(value, colleagues) : richHtmlToEditorHtml(value || '', colleagues);
  const [initialContent] = useState(toEditorHtml);

  const items = menu ? matches(menu.props.query) : [];
  const menuOpen = menu !== null && !blurred && !loading;
  const activeIndex = menu ? Math.min(menu.index, items.length - 1) : -1;

  const lastValueRef = useRef(value);
  const editedRef = useRef(false);

  const editor = useEditor({
    extensions,
    content: initialContent,
    parseOptions: PARSE_OPTIONS[mode],
    autofocus: autoFocus ? 'end' : false,
    immediatelyRender: false,
    shouldRerenderOnTransaction: mode === 'rich',
    coreExtensionOptions: mode === 'plain' ? { clipboardTextSerializer: { blockSeparator: '\n' } } : {},
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        spellcheck: 'true',
        class: cn(EDITABLE[mode], editorClassName),
        ...(id && { id }),
        ...(ariaLabel && { 'aria-label': ariaLabel }),
        ...(ariaLabelledby && { 'aria-labelledby': ariaLabelledby }),
        ...(placeholder && { 'aria-placeholder': placeholder }),
        ...(menuOpen &&
          items.length > 0 && {
            'aria-controls': listId,
            'aria-activedescendant': mentionOptionId(listId, activeIndex),
          }),
      },
      handlePaste: mode === 'plain' ? pastePlainText : undefined,
    },
    onFocus: () => setBlurred(false),
    onBlur: () => setBlurred(true),
    onUpdate: ({ editor, transaction }) => {
      // focus and blur can make the editor append an empty last paragraph: not an edit
      if (!transaction.docChanged) return;
      editedRef.current = true;
      lastValueRef.current = serialize(editor, mode);
      onChange(lastValueRef.current);
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed || value === lastValueRef.current) return;
    lastValueRef.current = value;
    const html = toEditorHtml();
    let cancelled = false;
    // Tiptap renders pills with flushSync, which React refuses inside an effect.
    // A newer value or an edit in the meantime wins.
    queueMicrotask(() => {
      if (cancelled || editor.isDestroyed || lastValueRef.current !== value) return;
      editedRef.current = false;
      editor.commands.setContent(createDocument(html, editor.schema, PARSE_OPTIONS[mode]), { emitUpdate: false });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new value reloads; new colleagues are handled below
  }, [value, editor]);

  // Colleagues usually arrive after the text is on screen.
  useEffect(() => {
    if (!editor) return;
    let cancelled = false;
    // Tiptap renders pills with flushSync, which React refuses inside an effect
    queueMicrotask(() => {
      if (!cancelled && !editor.isDestroyed && !editedRef.current) pillifyNames(editor, colleagues, mode);
    });
    return () => {
      cancelled = true;
    };
  }, [colleagues, editor, mode]);

  const frame = cn(FRAME[mode], className);

  if (!editor) {
    return (
      <div className={frame}>
        {mode === 'rich' && <div className="h-[34px] border-b bg-muted/30 flex-shrink-0" />}
        <div className={cn('flex-1', mode === 'rich' ? 'min-h-[160px]' : 'min-h-[78px]')} />
      </div>
    );
  }

  return (
    <ColleaguesContext.Provider value={colleagues}>
      <div className={frame}>
        {mode === 'rich' && <RichTextToolbar editor={editor} />}
        <div
          className={cn('relative flex-1', mode === 'rich' ? 'min-h-0 overflow-y-auto' : 'flex flex-col')}
        >
          {placeholder && (!value || value === '<p></p>') && (
            <div aria-hidden className="pointer-events-none absolute inset-x-3 top-2 text-sm text-muted-foreground">
              {placeholder}
            </div>
          )}
          <EditorContent editor={editor} className={cn(mode === 'plain' && 'flex flex-1 flex-col')} />
        </div>
      </div>
      {menuOpen && (
        <MentionMenu
          listId={listId}
          items={items}
          activeIndex={activeIndex}
          emptyText={colleagues.length === 0 ? 'Colleagues load after the first sync' : 'No colleagues found'}
          contextElement={editor.view.dom}
          clientRect={menu.props.clientRect}
          onActiveIndexChange={(index) => setMenu({ ...menu, index })}
          onPick={(c) => menu.props.command({ id: c.id, label: c.name })}
          onClose={() => closeSuggestion(editor)}
        />
      )}
    </ColleaguesContext.Provider>
  );
}
