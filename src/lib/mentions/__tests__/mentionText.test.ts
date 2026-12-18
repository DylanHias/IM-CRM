import { describe, it, expect } from 'vitest'
import { formatDisplayName } from '@/lib/utils/nameUtils'
import {
  splitMentions,
  plainTextToEditorHtml,
  richHtmlToEditorHtml,
  editorHtmlToRichHtml,
  filterColleagues,
  type MentionColleague,
} from '../mentionText'

const tom: MentionColleague = { id: 't1', name: 'Tom Stevens', email: null, photo: null }
const tomJones: MentionColleague = { id: 't2', name: 'Tom Stevens-Jones', email: null, photo: null }

describe('splitMentions', () => {
  it('splits text and mention', () => {
    expect(splitMentions('Went to A with @Tom Stevens', [tom])).toEqual([
      { kind: 'text', text: 'Went to A with ' },
      { kind: 'mention', colleague: tom, matched: '@Tom Stevens' },
    ])
  })

  it('longest match wins', () => {
    expect(splitMentions('@Tom Stevens-Jones', [tom, tomJones])).toEqual([
      { kind: 'mention', colleague: tomJones, matched: '@Tom Stevens-Jones' },
    ])
  })

  it('does not match when followed by a letter', () => {
    expect(splitMentions('@Tom Stevensson', [tom])).toEqual([{ kind: 'text', text: '@Tom Stevensson' }])
  })

  it('does not match emails', () => {
    expect(splitMentions('mail jan@Tom Stevens', [tom])).toEqual([
      { kind: 'text', text: 'mail jan@Tom Stevens' },
    ])
  })

  it('returns text for unknown names and empty colleague list', () => {
    expect(splitMentions('hi @Someone', [tom])).toEqual([{ kind: 'text', text: 'hi @Someone' }])
    expect(splitMentions('hi @Tom Stevens', [])).toEqual([{ kind: 'text', text: 'hi @Tom Stevens' }])
  })

  it('handles regex characters in names', () => {
    const c: MentionColleague = { id: 'c', name: 'A (B) C+', email: null, photo: null }
    expect(splitMentions('@A (B) C+', [c])).toEqual([{ kind: 'mention', colleague: c, matched: '@A (B) C+' }])
  })
})

describe('names as Dynamics may hand them back', () => {
  const zoe: MentionColleague = { id: 'z', name: 'Zoë Müller', email: null, photo: null }
  const matched = (text: string, c: MentionColleague[]) =>
    splitMentions(text, c).flatMap((s) => (s.kind === 'mention' ? [s.colleague.id] : []))

  it.each([
    ['a non-breaking space', '@Tom\u00a0Stevens'],
    ['a line wrap', '@Tom\nStevens'],
    ['a windows line wrap', '@Tom\r\n  Stevens'],
    ['several spaces', '@Tom   Stevens'],
  ])('finds a name with %s', (_n, text) => {
    expect(matched(`hi ${text}!`, [tom])).toEqual(['t1'])
  })

  it.each([
    ['NFC', 'Zo\u00eb M\u00fcller'],
    ['NFD', 'Zoe\u0308 Mu\u0308ller'],
  ])('finds an accented name in %s form, whichever form is stored', (_n, text) => {
    for (const name of [zoe.name.normalize('NFC'), zoe.name.normalize('NFD')]) {
      const c = { ...zoe, name }
      expect(matched(`@${text}`, [c])).toEqual(['z'])
    }
  })

  it('carries the text it matched', () => {
    const [, mention] = splitMentions('hi @Tom\u00a0 Stevens x', [tom])
    expect(mention).toEqual({ kind: 'mention', colleague: tom, matched: '@Tom\u00a0 Stevens' })
  })

  it('allows at most one line break inside a name', () => {
    expect(matched('@Tom\n\nStevens', [tom])).toEqual([])
    expect(matched('@Tom \r\n \r\n Stevens', [tom])).toEqual([])
    expect(matched('@Tom \r\n Stevens', [tom])).toEqual(['t1'])
    expect(plainTextToEditorHtml('@Tom\n\nStevens', [tom])).toBe('<p>@Tom</p><p></p><p>Stevens</p>')
    expect(richHtmlToEditorHtml('<p>@Tom\n\nStevens</p>', [tom])).toBe('<p>@Tom\n\nStevens</p>')
  })

  it('does not backtrack catastrophically', () => {
    const text = `@Tom${' '.repeat(50000)}x`
    const start = Date.now()
    expect(matched(text, [tom])).toEqual([])
    expect(Date.now() - start).toBeLessThan(1000)
  })

  it('keeps the boundary rules', () => {
    expect(matched('jan@Tom\u00a0Stevens', [tom])).toEqual([])
    expect(matched('@Tom\u00a0Stevensson', [tom])).toEqual([])
    expect(matched('@Tom\u00a0Stevens-Jones', [tom, tomJones])).toEqual(['t2'])
    expect(matched('@Zoe\u0308 Mu\u0308llerx', [zoe])).toEqual([])
  })

  it('loads variants into the editor as canonical pills', () => {
    const pill = '<span data-type="mention" data-id="t1" data-label="Tom Stevens"></span>'
    expect(richHtmlToEditorHtml('<p>hi @Tom&nbsp;Stevens and @Tom\r\nStevens</p>', [tom])).toBe(
      `<p>hi ${pill} and ${pill}</p>`,
    )
    expect(plainTextToEditorHtml('hi @Tom\u00a0Stevens', [tom])).toBe(`<p>hi ${pill}</p>`)
  })

  it('finds a plain name wrapped over a line and leaves the other text alone', () => {
    const pill = '<span data-type="mention" data-id="t1" data-label="Tom Stevens"></span>'
    expect(plainTextToEditorHtml('a\r\nwith @Tom\r\nStevens\nb  c', [tom])).toBe(
      `<p>a</p><p>with ${pill}</p><p>b  c</p>`,
    )
  })

  it('leaves text without mentions byte-identical', () => {
    const html = '<p>a&nbsp;b @Tom Stevenson jan@acme.be</p>'
    expect(richHtmlToEditorHtml(html, [tom, zoe])).toBe(html)
  })
})

describe('multi-part names', () => {
  const warda: MentionColleague = { id: 'w1', name: formatDisplayName('Ait Hamou, Warda'), email: null, photo: null }
  const wardaAit: MentionColleague = { id: 'w2', name: 'Warda Ait', email: null, photo: null }
  const ids = (text: string, c: MentionColleague[]) =>
    splitMentions(text, c).flatMap((s) => (s.kind === 'mention' ? [s.colleague.id] : []))
  const gaps = ['Warda\u00a0Ait\u00a0Hamou', 'Warda\nAit Hamou', 'Warda Ait\r\nHamou', 'Warda \r\n Ait\nHamou']

  it('formats the raw name', () => expect(warda.name).toBe('Warda Ait Hamou'))

  it.each(gaps)('is recognised in plain text and rich html with gaps %j', (gap) => {
    expect(ids(`hi @${gap}!`, [warda])).toEqual(['w1'])
    expect(plainTextToEditorHtml(`hi @${gap}!`, [warda])).toContain('data-id="w1"')
    expect(richHtmlToEditorHtml(`<p>hi @${gap.replace(/\u00a0/g, '&nbsp;')}!</p>`, [warda])).toContain('data-id="w1"')
  })

  it('lets the longest name win and still finds the shorter one', () => {
    expect(ids('@Warda Ait Hamou', [wardaAit, warda])).toEqual(['w1'])
    expect(ids('@Warda Ait', [warda, wardaAit])).toEqual(['w2'])
    expect(ids('@Warda Ait', [warda])).toEqual([])
  })

  it.each(['warda', 'ait', 'ait h', 'hamou', 'warda ait h', 'HAMOU', 'a'])('filters on %j', (q) => {
    expect(filterColleagues([tom, warda], q)).toEqual([warda])
  })

  it('does not match inside a word', () => {
    expect(filterColleagues([tom, warda], 'amou')).toEqual([])
    expect(filterColleagues([{ ...tom, name: 'Anne-Marie Dupont' }], 'marie')).toHaveLength(1)
  })
})

describe('matcher reuse', () => {
  it('gives the same result on every call and per list', () => {
    const list = [tom]
    const first = splitMentions('@Tom Stevens and @Tom Stevens', list)
    expect(first.filter((s) => s.kind === 'mention')).toHaveLength(2)
    expect(splitMentions('@Tom Stevens and @Tom Stevens', list)).toEqual(first)
    expect(splitMentions('@Tom Stevens', list)).toHaveLength(1)
    expect(splitMentions('@Tom Stevens-Jones', [tom, tomJones])).toEqual([
      { kind: 'mention', colleague: tomJones, matched: '@Tom Stevens-Jones' },
    ])
  })

  it('builds the pattern once per list', () => {
    const list = Array.from({ length: 300 }, (_, i) => ({ ...tom, id: `${i}`, name: `Tom Stevens${i}` }))
    let reads = 0
    const counted = list.map((c) => ({ ...c, get name() { reads++; return c.name } }))
    splitMentions('@Tom Stevens7', counted)
    const once = reads
    splitMentions('@Tom Stevens8', counted)
    expect(reads).toBe(once)
  })
})

describe('exact names', () => {
  it('matches exact name only', () => {
    const dylan: MentionColleague = { id: 'd', name: 'Dylan Hias', email: null, photo: null }
    const found = (text: string) => splitMentions(text, [dylan]).some((s) => s.kind === 'mention')
    expect(found('hi @Dylan Hias.')).toBe(true)
    expect(found('hi @Dylan Hiasx')).toBe(false)
    expect(found('hi @dylan hias')).toBe(false)
  })
})

describe('filterColleagues', () => {
  const berg: MentionColleague = { id: 'b', name: 'Jan Van den Berg', email: null, photo: null }

  it('matches the start of first, last or full name, ignoring case', () => {
    expect(filterColleagues([tom, berg], 'TO')).toEqual([tom])
    expect(filterColleagues([tom, berg], 'van d')).toEqual([berg])
    expect(filterColleagues([tom, berg], 'tom st')).toEqual([tom])
    expect(filterColleagues([tom, berg], 'om')).toEqual([])
    expect(filterColleagues([tom, berg], '')).toEqual([tom, berg])
  })
})

describe('plainTextToEditorHtml', () => {
  it('treats windows line endings as one line break', () => {
    expect(plainTextToEditorHtml('a\r\nb', [])).toBe('<p>a</p><p>b</p>')
  })

  it('escapes, wraps lines and mentions', () => {
    expect(plainTextToEditorHtml('a <b>\n\n@Tom Stevens', [tom])).toBe(
      '<p>a &lt;b&gt;</p><p></p><p><span data-type="mention" data-id="t1" data-label="Tom Stevens"></span></p>',
    )
  })

  it('escapes attribute values', () => {
    const jan: MentionColleague = { id: 'j"1', name: "Jan D'Hondt", email: null, photo: null }
    expect(plainTextToEditorHtml("@Jan D'Hondt", [jan])).toBe(
      '<p><span data-type="mention" data-id="j&quot;1" data-label="Jan D&#39;Hondt"></span></p>',
    )
  })
})

describe('rich html round trip', () => {
  it('leaves names in preformatted blocks as text', () => {
    const html = '<pre><code>@Tom Stevens</code></pre>'
    expect(richHtmlToEditorHtml(html, [tom])).toBe(html)
  })

  it('restores original html', () => {
    const html = '<p>with <b>@Tom Stevens</b></p>'
    const editor = richHtmlToEditorHtml(html, [tom])
    expect(editor).toContain('data-type="mention"')
    expect(editorHtmlToRichHtml(editor)).toBe(html)
  })

  it('adds no space where formatting or a line break already separates the name', () => {
    const pill = '<span data-type="mention" data-id="t1" data-label="Tom Stevens"></span>'
    expect(editorHtmlToRichHtml(`<p>x<strong>${pill}</strong>y<br>${pill}<br>z&nbsp;${pill}</p>`)).toBe(
      '<p>x<strong>@Tom Stevens</strong>y<br>@Tom Stevens<br>z&nbsp;@Tom Stevens</p>',
    )
  })

  it('leaves html without mentions byte-identical', () => {
    const html = '<p>a<br/>b&nbsp;c jan@acme.be <i>x</p>'
    expect(richHtmlToEditorHtml(html, [tom])).toBe(html)
    expect(editorHtmlToRichHtml(html)).toBe(html)
    expect(editorHtmlToRichHtml(richHtmlToEditorHtml(html, [tom]))).toBe(html)
  })
})
