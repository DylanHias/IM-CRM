import { describe, it, expect } from 'vitest';
import { descriptionForMode, viewDescription } from '@/lib/mentions/descriptionFormat';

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
