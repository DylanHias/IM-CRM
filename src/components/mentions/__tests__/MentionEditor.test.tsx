import { useState } from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import type { MentionColleague } from '@/lib/mentions/mentionText';

const directory = vi.hoisted(() => ({
  current: { colleagues: [] as MentionColleague[], loading: false },
}));
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => directory.current }));

import { MentionEditor } from '@/components/mentions/MentionEditor';
import { MentionText } from '@/components/mentions/MentionText';
import { RichTextEditor } from '@/components/ui/rich-text-editor';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

const person = (id: string, name: string, jobTitle: string | null = null): MentionColleague => ({
  id,
  name,
  email: null,
  photo: null,
  jobTitle,
});
const tom = person('t1', 'Tom Stevens', 'Account Manager');
const tomas = person('t2', 'Tomas Baker');
const ann = person('a1', 'Ann Peeters');

const setColleagues = (colleagues: MentionColleague[], loading = false) => {
  directory.current = { colleagues, loading };
};

const textbox = () => screen.getByRole('textbox', { hidden: true });
const editor = () => (textbox() as HTMLElement & { editor: Editor }).editor;
const type = (text: string) =>
  act(async () => {
    editor().commands.insertContent({ type: 'text', text });
  });
const typeAtEnd = async (text: string) => {
  act(() => {
    editor().commands.setTextSelection(editor().state.doc.content.size - 1);
  });
  await type(text);
};
/** Returns whether the editor consumed the key. */
const press = async (key: string, init: KeyboardEventInit = {}) => {
  let handled = false;
  await act(async () => {
    handled = !fireEvent.keyDown(textbox(), { key, ...init });
  });
  return handled;
};
const optionNames = () => screen.getAllByRole('option', { hidden: true }).map((o) => o.textContent);
const menu = () => screen.queryByRole('listbox', { hidden: true });
const pillCount = () => textbox().querySelectorAll('[role="img"]').length;

beforeAll(() => {
  // jsdom has no layout
  const rect = () => new DOMRect(10, 10, 5, 20);
  Range.prototype.getBoundingClientRect = rect;
  Range.prototype.getClientRects = () => [rect()] as unknown as DOMRectList;
});

beforeEach(() => setColleagues([ann, tom, tomas]));

describe('MentionEditor plain mode', () => {
  it('emits plain text with mentions after an edit', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value={'line 1\n\nwith @Tom Stevens'} onChange={onChange} />);
    await waitFor(() => expect(pillCount()).toBe(1));
    await typeAtEnd('!');
    expect(onChange).toHaveBeenLastCalledWith('line 1\n\nwith @Tom Stevens!');
  });

  it.each([
    ['multiple and leading spaces', '  a   b'],
    ['blank lines', 'a\n\n\nb'],
    ['tabs and markup', '\t<b>a & b</b>'],
  ])('preserves %s', async (_name, value) => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value={value} onChange={onChange} />);
    await typeAtEnd('!');
    expect(onChange).toHaveBeenLastCalledWith(`${value}!`);
  });

  it('preserves trailing newlines', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value={'a\n\n'} onChange={onChange} />);
    act(() => {
      editor().commands.setTextSelection(1);
    });
    await type('!');
    expect(onChange).toHaveBeenLastCalledWith('!a\n\n');
  });

  it('reads windows line endings as single line breaks', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value={'a\r\nb'} onChange={onChange} />);
    await typeAtEnd('!');
    expect(onChange).toHaveBeenLastCalledWith('a\nb!');
  });

  it('does not emit on mount, focus or blur', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value={' a  b\n'} onChange={onChange} />);
    fireEvent.focus(textbox());
    fireEvent.blur(textbox());
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
  });

  it('starts a new line on Enter and Shift+Enter', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value="a" onChange={onChange} />);
    await typeAtEnd('b');
    await press('Enter');
    await press('Enter', { shiftKey: true });
    await type('c');
    expect(onChange).toHaveBeenLastCalledWith('ab\n\nc');
  });

  it('pastes rich content as plain text', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value="" onChange={onChange} />);
    const event = createEvent.paste(textbox(), {
      clipboardData: {
        getData: (format: string) =>
          format === 'text/html' ? '<h1>Big</h1><ul><li><b>x</b></li></ul>' : 'Big\r\n\r\n  x',
        files: [],
      },
    });
    await act(async () => {
      fireEvent(textbox(), event);
    });
    expect(onChange).toHaveBeenLastCalledWith('Big\n\n  x');
    expect(textbox().querySelector('h1, ul, b')).toBeNull();
  });

  it('copies lines with a single line break', () => {
    render(<MentionEditor mode="plain" value={'a\nb'} onChange={vi.fn()} />);
    const setData = vi.fn();
    act(() => {
      editor().commands.selectAll();
    });
    const event = createEvent.copy(textbox(), { clipboardData: { setData, clearData: vi.fn() } });
    fireEvent(textbox(), event);
    expect(setData).toHaveBeenCalledWith('text/plain', 'a\nb');
  });

  it('exposes an accessible multiline textbox and has no toolbar', () => {
    render(
      <MentionEditor mode="plain" value="" onChange={vi.fn()} id="need" aria-label="Customer need" placeholder="Type here" />,
    );
    const box = screen.getByRole('textbox', { name: 'Customer need' });
    expect(box).toHaveAttribute('aria-multiline', 'true');
    expect(box).toHaveAttribute('spellcheck', 'true');
    expect(box).toHaveAttribute('id', 'need');
    expect(screen.getByText('Type here')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('loads a new value from outside but leaves the caret alone for its own echo', async () => {
    function Form() {
      const [value, setValue] = useState('abc');
      return (
        <>
          <MentionEditor mode="plain" value={value} onChange={setValue} />
          <button onClick={() => setValue('reset @Tom Stevens')}>reset</button>
        </>
      );
    }
    render(<Form />);
    act(() => {
      editor().commands.setTextSelection(2);
    });
    await type('X');
    expect(textbox().textContent).toBe('aXbc');
    expect(editor().state.selection.from).toBe(3);
    await act(async () => screen.getByText('reset').click());
    expect(textbox().textContent).toContain('reset ');
    expect(pillCount()).toBe(1);
  });
});

describe('MentionEditor late colleagues', () => {
  const setup = (value: string) => {
    setColleagues([], true);
    const onChange = vi.fn();
    const ui = () => <MentionEditor mode="plain" value={value} onChange={onChange} />;
    const { rerender } = render(ui());
    const arrive = (list = [ann, tom, tomas]) =>
      act(async () => {
        setColleagues(list);
        rerender(ui());
      });
    return { onChange, arrive };
  };

  it('turns stored names into pills silently, keeping caret and history', async () => {
    const { onChange, arrive } = setup('hi @Tom Stevens and more');
    act(() => {
      editor().commands.setTextSelection(editor().state.doc.content.size - 1 - 'more'.length);
    });
    await arrive();
    expect(pillCount()).toBe(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(editor().state.selection.$from.nodeBefore?.text).toBe(' and ');
    expect(editor().state.selection.$from.nodeAfter?.text).toBe('more');
    expect(editor().can().undo()).toBe(false);
    await type('X');
    expect(onChange).toHaveBeenLastCalledWith('hi @Tom Stevens and Xmore');
    act(() => {
      editor().commands.undo();
    });
    expect(pillCount()).toBe(1);
    expect(onChange).toHaveBeenLastCalledWith('hi @Tom Stevens and more');
  });

  it('turns a name Dynamics changed into a pill and keeps the text after it', async () => {
    const { onChange, arrive } = setup('hi @Tom\u00a0Stevens and more');
    await arrive();
    expect(pillCount()).toBe(1);
    expect(textbox().textContent).toContain(' and more');
    expect(onChange).not.toHaveBeenCalled();
    await typeAtEnd('!');
    expect(onChange).toHaveBeenLastCalledWith('hi @Tom Stevens and more!');
  });

  describe('a name wrapped over a line', () => {
    const plainText = () => editor().getText({ blockSeparator: '\n' });

    it.each([['\n'], ['\r\n'], ['  \r\n  ']])('becomes one pill when colleagues arrive (%j)', async (wrap) => {
      const { onChange, arrive } = setup(`x @Tom${wrap}Stevens y\nz`);
      await arrive();
      expect(pillCount()).toBe(1);
      expect(plainText()).toBe('x @Tom Stevens y\nz');
      expect(onChange).not.toHaveBeenCalled();
      expect(editor().can().undo()).toBe(false);
      await typeAtEnd('!');
      expect(onChange).toHaveBeenLastCalledWith('x @Tom Stevens y\nz!');
    });

    it('keeps the caret right after the name', async () => {
      const { onChange, arrive } = setup('x @Tom\nStevens y');
      act(() => {
        editor().commands.setTextSelection(editor().state.doc.content.size - 1 - ' y'.length);
      });
      await arrive();
      const { $from } = editor().state.selection;
      expect($from.nodeBefore?.type.name).toBe('mention');
      expect($from.nodeAfter?.text).toBe(' y');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('finds two mentions when one of them is wrapped', async () => {
      const { arrive } = setup('@Ann Peeters and @Tom\nStevens.\nend');
      await arrive();
      expect(pillCount()).toBe(2);
      expect(plainText()).toBe('@Ann Peeters and @Tom Stevens.\nend');
    });

    it('does not join a name over a blank line, with colleagues up front or arriving late', async () => {
      const value = 'a @Tom\n\nStevens b';
      const { arrive } = setup(value);
      await arrive();
      expect(pillCount()).toBe(0);
      expect(plainText()).toBe(value);
      cleanup();
      setColleagues([ann, tom, tomas]);
      render(<MentionEditor mode="plain" value={value} onChange={vi.fn()} />);
      await act(async () => {});
      expect(pillCount()).toBe(0);
      expect(plainText()).toBe(value);
    });

    it.each(['Warda\nAit Hamou', 'Warda Ait\r\nHamou', 'Warda\nAit\nHamou'])(
      'tags a multi-part name wrapped as %j',
      async (name) => {
        const { onChange, arrive } = setup(`hi @${name} ok`);
        await arrive([{ ...tom, id: 'w1', name: 'Warda Ait Hamou' }, { ...tom, id: 'w2', name: 'Warda Ait' }]);
        expect(pillCount()).toBe(1);
        expect(plainText()).toBe('hi @Warda Ait Hamou ok');
        expect(onChange).not.toHaveBeenCalled();
      },
    );

    it('tags a name at the start of a later line and after a pill', async () => {
      const { onChange, arrive } = setup('a\n@Tom Stevens\n@Ann Peeters and @Tomas Baker');
      await arrive();
      expect(pillCount()).toBe(3);
      expect(plainText()).toBe('a\n@Tom Stevens\n@Ann Peeters and @Tomas Baker');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('is left alone once the user has edited', async () => {
      const { arrive } = setup('x @Tom\nStevens');
      await typeAtEnd('!');
      await arrive();
      expect(pillCount()).toBe(0);
    });
  });

  it('leaves text alone once the user has edited', async () => {
    const { onChange, arrive } = setup('hi @Tom Stevens');
    await typeAtEnd('!');
    await arrive();
    expect(pillCount()).toBe(0);
    expect(textbox().textContent).toBe('hi @Tom Stevens!');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('does not claim there are no colleagues while they load', async () => {
    const { arrive } = setup('');
    await type('@to');
    expect(menu()).toBeNull();
    expect(screen.queryByText(/Colleagues load/)).toBeNull();
    await arrive();
    expect(optionNames()).toHaveLength(2);
  });
});

describe('MentionEditor rich values with colleagues arriving after mount', () => {
  const warda = person('w1', 'Warda Ait Hamou');
  const everyone = () => [ann, tom, tomas, warda];
  const mountLate = async (value: string, onChange = vi.fn()) => {
    setColleagues([], true);
    const ui = () => <MentionEditor mode="rich" value={value} onChange={onChange} />;
    const { rerender } = render(ui());
    await act(async () => {
      setColleagues(everyone());
      rerender(ui());
    });
    return onChange;
  };
  const mountUpFront = async (value: string) => {
    setColleagues(everyone());
    render(<MentionEditor mode="rich" value={value} onChange={vi.fn()} />);
    await act(async () => {});
  };

  it.each([
    ['a later paragraph', '<p>a</p><p>@Tom Stevens x</p>'],
    ['after a line break', '<p>a<br>@Tom Stevens x</p>'],
    ['a later list item', '<ul><li><p>a</p></li><li><p>@Tom Stevens</p></li></ul>'],
  ])('tags a name in %s', async (_name, value) => {
    const onChange = await mountLate(value);
    expect(pillCount()).toBe(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('gives the same result as colleagues up front for a name inside formatting', async () => {
    const value = '<p>x<strong>@Tom Stevens</strong></p>';
    await mountLate(value);
    const late = editor().getHTML();
    cleanup();
    await mountUpFront(value);
    expect(late).toBe(editor().getHTML());
    expect(pillCount()).toBe(1);
  });

  it.each([
    ['a name in the first paragraph', '<p>@Tom Stevens</p>'],
    ['a later paragraph', '<p>a</p><p>@Tom Stevens x</p>'],
    ['after a line break', '<p>a<br>@Tom Stevens x</p>'],
    ['a later list item', '<ul><li><p>a</p></li><li><p>@Tom Stevens</p></li></ul>'],
    ['a multi-part name at the start of a later paragraph', '<p>a</p><p>@Warda Ait Hamou</p>'],
    ['a name with &nbsp;', '<p>hi @Tom&nbsp;Stevens</p>'],
    ['a name split by a line break', '<p>hi @Tom<br>Stevens</p>'],
    ['a name split by a paragraph', '<p>hi @Tom</p><p>Stevens</p>'],
    ['a name split by formatting', '<p>hi @Tom <strong>Stevens</strong></p>'],
    // the editor allows only text in a code block, so MentionText may differ there
    ['a code block', '<pre><code>@Tom Stevens</code></pre>'],
  ])('late, up front and read-only agree for %s', async (name, value) => {
    await mountLate(value);
    const late = pillCount();
    cleanup();
    await mountUpFront(value);
    const upFront = pillCount();
    cleanup();
    const readOnly = render(<MentionText mode="rich" text={value} />).container.querySelectorAll('[role="img"]').length;
    expect(late).toBe(upFront);
    if (name !== 'a code block') expect(late).toBe(readOnly);
  });
});

describe('MentionEditor rich mode', () => {
  it('does not emit when mounted and blurred', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="rich" value="<p>hi <strong>@Tom Stevens</strong></p>" onChange={onChange} />);
    await waitFor(() => expect(pillCount()).toBe(1));
    fireEvent.focus(textbox());
    fireEvent.blur(textbox());
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows a name Dynamics changed as a pill', async () => {
    render(<MentionEditor mode="rich" value={'<p>hi @Tom&nbsp;Stevens\r\nx</p>'} onChange={vi.fn()} />);
    await waitFor(() => expect(pillCount()).toBe(1));
  });

  it('does not emit on focus when the text ends in a list', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="rich" value="<ul><li><p>a</p></li></ul>" onChange={onChange} />);
    fireEvent.focus(textbox());
    fireEvent.blur(textbox());
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
  });

  it('emits html with the mention as text', async () => {
    const onChange = vi.fn();
    render(<RichTextEditor value="<p>hi <strong>@Tom Stevens</strong></p>" onChange={onChange} />);
    await typeAtEnd('!');
    expect(onChange).toHaveBeenLastCalledWith('<p>hi <strong>@Tom Stevens!</strong></p>');
  });

  it('keeps a code block holding a name intact', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="rich" value="<pre><code>x @Tom Stevens y</code></pre><p>z</p>" onChange={onChange} />);
    await typeAtEnd('!');
    expect(onChange).toHaveBeenLastCalledWith('<pre><code>x @Tom Stevens y</code></pre><p>z!</p>');
  });

  it('keeps the toolbar', () => {
    render(<RichTextEditor value="" onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Bold' })).toBeInTheDocument();
  });
});

describe('a tag glued to other text', () => {
  const warda = person('w1', 'Warda Ait');
  const pills: Record<string, MentionColleague> = { '[tom]': tom, '[warda]': warda };
  const content = (doc: string) =>
    doc.split(/(\[\w+\])/).filter(Boolean).map((part) =>
      part in pills
        ? { type: 'mention', attrs: { id: pills[part].id, label: pills[part].name } }
        : { type: 'text', text: part },
    );
  const shownNames = () => screen.getAllByRole('img', { hidden: true }).map((p) => p.getAttribute('aria-label'));

  // [what is in the editor, what is saved]
  it.each([
    ['a[tom]', 'a @Tom Stevens'],
    ['/[tom]', '/ @Tom Stevens'],
    ['[tom]-x', '@Tom Stevens -x'],
    ['[tom]x', '@Tom Stevens x'],
    ['a[tom]-x', 'a @Tom Stevens -x'],
    ['[tom][warda]', '@Tom Stevens @Warda Ait'],
    ['[tom][warda]é', '@Tom Stevens @Warda Ait é'],
    ['[tom]', '@Tom Stevens'],
    ['hi [tom] there', 'hi @Tom Stevens there'],
    ['[tom], [warda].', '@Tom Stevens, @Warda Ait.'],
    ['([tom]) "[warda]"', '(@Tom Stevens) "@Warda Ait"'],
  ])('%s is saved readable and comes back as the same pills', async (doc, saved) => {
    for (const mode of ['plain', 'rich'] as const) {
      setColleagues([ann, tom, warda, person('t3', 'Tom Stevens-Jones')]);
      const onChange = vi.fn();
      render(<MentionEditor mode={mode} value="" onChange={onChange} />);
      await act(async () => {
        editor().commands.insertContent(content(doc));
      });
      const names = shownNames();
      const value = onChange.mock.lastCall?.[0] as string;
      expect(value).toBe(mode === 'plain' ? saved : `<p>${saved}</p>`);
      cleanup();

      render(<MentionEditor mode={mode} value={value} onChange={vi.fn()} />);
      await act(async () => {});
      expect(shownNames()).toEqual(names);
      cleanup();
      render(<MentionText mode={mode} text={value} />);
      expect(shownNames()).toEqual(names);
      cleanup();
    }
  });
});

describe('MentionEditor menu', () => {
  const setup = (mode: 'plain' | 'rich' = 'plain') => {
    const onChange = vi.fn();
    render(<MentionEditor mode={mode} value="" onChange={onChange} />);
    act(() => textbox().focus());
    return onChange;
  };

  it('picks with the keyboard', async () => {
    const onChange = setup();
    await type('@to');
    expect(optionNames()).toEqual(['TSTom StevensAccount Manager', 'TBTomas Baker']);
    const options = screen.getAllByRole('option', { hidden: true });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(textbox()).toHaveAttribute('aria-activedescendant', options[0].id);
    await press('ArrowUp');
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    await press('ArrowDown');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(await press('Enter')).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith('@Tom Stevens ');
    expect(menu()).toBeNull();
    expect(pillCount()).toBe(1);
  });

  it('ArrowDown then Enter picks the second match', async () => {
    const onChange = setup();
    await type('@to');
    await press('ArrowDown');
    await press('Enter');
    expect(onChange).toHaveBeenLastCalledWith('@Tomas Baker ');
  });

  it('picks with Tab in rich mode', async () => {
    const onChange = setup('rich');
    await type('@ann');
    await press('Tab');
    expect(onChange).toHaveBeenLastCalledWith('<p>@Ann Peeters </p>');
  });

  it('narrows on a query with a space and matches last names', async () => {
    setup();
    await type('@tom st');
    expect(optionNames()).toEqual(['TSTom StevensAccount Manager']);
    await act(async () => {
      editor().commands.setContent('', { emitUpdate: false });
    });
    await type('@pee');
    expect(optionNames()).toEqual(['APAnn Peeters']);
  });

  it('closes when a query with a space matches nobody', async () => {
    setup();
    await type('@zzz');
    expect(screen.getByText('No colleagues found')).toBeInTheDocument();
    await type(' hello');
    expect(screen.queryByText('No colleagues found')).toBeNull();
  });

  it('lets Enter and Tab through when there is nothing to pick', async () => {
    const onChange = setup();
    await type('@zzz');
    expect(await press('Tab')).toBe(false);
    await press('Enter');
    await type('x');
    expect(onChange).toHaveBeenLastCalledWith('@zzz\nx');
  });

  it.each(['(', '[', '{', '"', "'", 'a ', 'mail jan@acme.be ('])('opens after %s', async (prefix) => {
    setup();
    await type(`${prefix}@to`);
    expect(menu()).not.toBeNull();
  });

  it.each(['jan', '-', '/'])('stays closed after %s', async (prefix) => {
    setup();
    await type(`${prefix}@to`);
    expect(menu()).toBeNull();
  });

  it('finds a multi-part name by its last word and inserts one pill', async () => {
    setColleagues([ann, tom, person('w1', 'Warda Ait Hamou')]);
    const onChange = setup();
    await type('@hamou');
    expect(optionNames()).toEqual(['WAWarda Ait Hamou']);
    await press('Enter');
    expect(pillCount()).toBe(1);
    expect(onChange).toHaveBeenLastCalledWith('@Warda Ait Hamou ');
  });

  it('Escape closes without inserting and stays closed for that mention', async () => {
    const onChange = setup();
    await type('@to');
    await press('Escape');
    expect(menu()).toBeNull();
    await type('m');
    expect(menu()).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith('@tom');
  });

  it('explains an empty colleague list', async () => {
    setColleagues([]);
    const onChange = setup();
    await type('@x');
    expect(screen.getByText('Colleagues load after the first sync')).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('@x');
  });

  it('stops explaining an empty list once a space is typed, unless it is loading', async () => {
    setColleagues([]);
    setup();
    await type('@x y');
    expect(screen.queryByText('Colleagues load after the first sync')).toBeNull();
  });

  it('loads a value holding a pill without React warnings', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = render(<MentionEditor mode="plain" value="" onChange={vi.fn()} />);
    rerender(<MentionEditor mode="plain" value="hi @Tom Stevens" onChange={vi.fn()} />);
    await waitFor(() => expect(pillCount()).toBe(1));
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('hides while the editor is not focused', async () => {
    setup();
    await type('@to');
    expect(menu()).not.toBeNull();
    await act(async () => textbox().blur());
    expect(menu()).toBeNull();
    await act(async () => textbox().focus());
    expect(menu()).not.toBeNull();
  });

  it('Backspace deletes a whole pill', async () => {
    const onChange = vi.fn();
    render(<MentionEditor mode="plain" value="hi @Tom Stevens" onChange={onChange} />);
    act(() => {
      editor().commands.setTextSelection(editor().state.doc.content.size - 1);
    });
    await press('Backspace');
    expect(onChange).toHaveBeenLastCalledWith('hi ');
  });

  describe('inside a modal dialog', () => {
    const setupDialog = () => {
      const onChange = vi.fn();
      const onOpenChange = vi.fn();
      render(
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Edit</DialogTitle>
            <MentionEditor mode="plain" value="" onChange={onChange} autoFocus />
          </DialogContent>
        </Dialog>,
      );
      return { onChange, onOpenChange };
    };

    it('Escape closes only the menu, the next one reaches the dialog', async () => {
      const { onOpenChange } = setupDialog();
      await type('@to');
      await press('Escape');
      expect(menu()).toBeNull();
      expect(onOpenChange).not.toHaveBeenCalled();
      await press('Escape');
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('lets wheel and touch scrolling reach the menu', async () => {
      setupDialog();
      await type('@to');
      const option = screen.getAllByRole('option', { hidden: true })[0];
      for (const make of [
        () => createEvent.wheel(option, { cancelable: true }),
        () => createEvent.touchMove(option, { cancelable: true }),
      ]) {
        const event = make();
        await act(async () => {
          fireEvent(option, event);
        });
        expect(event.defaultPrevented).toBe(false);
      }
    });

    it('picks with the mouse and keeps focus in the editor', async () => {
      const { onChange, onOpenChange } = setupDialog();
      expect(textbox()).toHaveFocus();
      await type('@to');
      // the dialog turns pointer events off for the rest of the page
      expect(menu()).toHaveStyle({ pointerEvents: 'auto' });
      const option = screen.getAllByRole('option', { hidden: true })[1];
      await act(async () => {
        fireEvent.pointerDown(option);
        expect(fireEvent.mouseDown(option)).toBe(false); // prevented, so no focus change
        fireEvent.click(option);
      });
      expect(onChange).toHaveBeenLastCalledWith('@Tomas Baker ');
      expect(textbox()).toHaveFocus();
      expect(onOpenChange).not.toHaveBeenCalled();
    });
  });
});
