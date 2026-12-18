import { describe, it, expect } from 'vitest';
import { plainTextToEditorHtml } from '@/lib/mentions/mentionText';
import {
  convertDescription,
  descriptionForMode,
  descriptionIsEmpty,
  descriptionToSave,
  modeForType,
  richToPlain,
  viewDescription,
} from '@/lib/mentions/descriptionFormat';

describe('descriptionForMode', () => {
  it('plain to rich keeps line breaks and escapes markup', () => {
    expect(descriptionForMode('1 < 2 & 3\n\nd', 'rich')).toBe('<p>1 &lt; 2 &amp; 3</p><p></p><p>d</p>');
  });

  it('rich to plain gives lines without tags or entities', () => {
    expect(descriptionForMode('<p>Tom &amp; Jerry</p><ul><li>one</li><li>two<br>three</li></ul>', 'plain')).toBe(
      'Tom & Jerry\none\ntwo\nthree',
    );
  });

  it('leaves text already in the target format alone', () => {
    expect(descriptionForMode('<p>x</p>', 'rich')).toBe('<p>x</p>');
    expect(descriptionForMode('a\nb', 'plain')).toBe('a\nb');
  });

  it('keeps a tag as @Name text', () => {
    expect(descriptionForMode('<p>hi @Warda Ait Hamou</p>', 'plain')).toBe('hi @Warda Ait Hamou');
  });

  it('turns an empty editor into empty text', () => {
    expect(descriptionForMode('<p></p>', 'plain')).toBe('');
  });
});

describe('viewDescription', () => {
  it('shows a call as plain text', () => {
    expect(viewDescription('call', 'a\nb')).toEqual({ text: 'a\nb', mode: 'plain' });
  });
  it('shows a call that holds html as rich', () => {
    expect(viewDescription('call', '<p>a</p>')).toEqual({ text: '<p>a</p>', mode: 'rich' });
  });
  it('keeps line breaks of old plain meetings', () => {
    expect(viewDescription('meeting', 'a\nb')).toEqual({ text: '<p>a</p><p>b</p>', mode: 'rich' });
  });
});

const PLAIN_LOOKALIKES = [
  'Ask Tom <tom@x.be>\nsecond line',
  'a<b and c>d\nnext',
  'use <b> here\nnext',
  'x <i> y <u>',
  '1 < 2 and 3 > 2',
  'budget <p and more',
  '2 > 1, budget <p and more',
];

describe('html detection', () => {
  it.each(PLAIN_LOOKALIKES)('leaves %j alone in both directions', (text) => {
    expect(descriptionForMode(text, 'plain')).toBe(text);
    expect(viewDescription('call', text)).toEqual({ text, mode: 'plain' });
  });

  it.each(['<p ', '<b ', '<b> ', '</b '])('stays fast on a long text full of %j', (part) => {
    const text = part.repeat(50_000);
    const start = Date.now();
    expect(viewDescription('call', text).mode).toBe('plain');
    expect(Date.now() - start).toBeLessThan(500);
  });

  it('still recognises real html', () => {
    expect(descriptionForMode('<p class="x">a</p>', 'plain')).toBe('a');
    expect(descriptionForMode('<p>a</p>', 'plain')).toBe('a');
    expect(descriptionForMode('x<br>y', 'plain')).toBe('x\ny');
    expect(descriptionForMode('<b>bold</b> text', 'plain')).toBe('bold text');
    expect(descriptionForMode('<a href="https://a.be">link</a>', 'plain')).toBe('link');
  });
});

describe('convertDescription', () => {
  it.each(PLAIN_LOOKALIKES)('keeps %j exact from call to meeting and back', (text) => {
    const rich = convertDescription(text, 'plain', 'rich');
    expect(convertDescription(rich, 'rich', 'plain')).toBe(text);
  });

  it('changes nothing between two rich types', () => {
    expect(convertDescription('<p>x</p>', 'rich', 'rich')).toBe('<p>x</p>');
  });
});

describe('richToPlain', () => {
  it.each([
    ['<p><strong>Attendees:</strong>@Tom Stevens ok</p>', 'Attendees: @Tom Stevens ok'],
    ['<p>x<strong>@Tom Stevens</strong></p>', 'x @Tom Stevens'],
    ['<p><em>met </em>@Tom Stevens</p>', 'met @Tom Stevens'],
    ['<p>(<em>@Tom Stevens</em>)</p>', '(@Tom Stevens)'],
    ['<p>mail <b>tom</b>@x.be</p>', 'mail tom@x.be'],
  ])('keeps a tag readable next to formatted text: %s', (html, text) => {
    expect(richToPlain(html)).toBe(text);
  });

  it.each([
    ['list with paragraphs', '<p>intro</p><ul><li><p>one</p></li><li><p>two</p></li></ul><p>end</p>', 'intro\none\ntwo\nend'],
    ['nested list', '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>', 'a\nb'],
    ['empty paragraph', '<p>a</p><p></p><p>b</p>', 'a\n\nb'],
    ['heading and br', '<h2>T</h2><p>x<br>y</p>', 'T\nx\ny'],
    ['nested divs', '<div>hello<div>world</div></div>', 'hello\nworld'],
    ['table cells', '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>', 'a\tb\nc\td'],
    ['style and script', '<style>p{color:red}</style><p>x</p><script>1</script>', 'x'],
    ['entities', '<p>a&nbsp;&amp;&nbsp;b</p>', 'a & b'],
  ])('%s', (_name, html, expected) => {
    expect(richToPlain(html)).toBe(expected);
  });

  it.each(['a\n\nb', 'a\n\n', '\n\nx', 'one\ntwo\n\n\nthree', '  a   b', ''])('is the inverse of plain to editor html for %j', (text) => {
    expect(richToPlain(plainTextToEditorHtml(text, []))).toBe(text);
  });
});

describe('modeForType', () => {
  it('is plain for calls only', () => {
    expect(modeForType('call')).toBe('plain');
    expect(modeForType('meeting')).toBe('rich');
    expect(modeForType('note')).toBe('rich');
  });
});

describe('descriptionToSave', () => {
  const open = (stored: string, type: string) => descriptionForMode(stored, modeForType(type));

  it.each([
    ['a call stored as html with a link', 'call', '<p>see <a href="https://a.be">link</a></p>'],
    ['an old plain-text meeting', 'meeting', 'line one\nline two'],
    ['a call with an email in brackets', 'call', 'Ask Tom <tom@x.be>\nsecond line'],
  ])('saves %s exactly as stored when untouched', (_name, type, stored) => {
    expect(descriptionToSave(stored, open(stored, type), open(stored, type), modeForType(type))).toBe(stored);
  });

  it('keeps an empty stored value empty', () => {
    expect(descriptionToSave(null, '', '', 'plain')).toBeNull();
  });

  it('saves the edited text', () => {
    expect(descriptionToSave('old', 'old', 'new', 'plain')).toBe('new');
  });

  it('does not treat a plain call that is only <tom@x.be> as empty', () => {
    expect(descriptionIsEmpty('<tom@x.be>', 'plain')).toBe(false);
    expect(descriptionToSave(null, '', '<tom@x.be>', 'plain')).toBe('<tom@x.be>');
    expect(descriptionIsEmpty('  \n ', 'plain')).toBe(true);
    expect(descriptionIsEmpty('<p></p>', 'rich')).toBe(true);
  });
});
