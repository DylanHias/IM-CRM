import { describe, it, expect } from 'vitest'
import {
  splitMentions,
  mentionsName,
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
      { kind: 'mention', colleague: tom },
    ])
  })

  it('longest match wins', () => {
    expect(splitMentions('@Tom Stevens-Jones', [tom, tomJones])).toEqual([
      { kind: 'mention', colleague: tomJones },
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
    expect(splitMentions('@A (B) C+', [c])).toEqual([{ kind: 'mention', colleague: c }])
  })
})

describe('mentionsName', () => {
  it('matches exact name only', () => {
    expect(mentionsName('hi @Dylan Hias.', 'Dylan Hias')).toBe(true)
    expect(mentionsName('hi @Dylan Hiasx', 'Dylan Hias')).toBe(false)
    expect(mentionsName('hi @dylan hias', 'Dylan Hias')).toBe(false)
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

  it('leaves html without mentions byte-identical', () => {
    const html = '<p>a<br/>b&nbsp;c jan@acme.be <i>x</p>'
    expect(richHtmlToEditorHtml(html, [tom])).toBe(html)
    expect(editorHtmlToRichHtml(html)).toBe(html)
    expect(editorHtmlToRichHtml(richHtmlToEditorHtml(html, [tom]))).toBe(html)
  })
})
