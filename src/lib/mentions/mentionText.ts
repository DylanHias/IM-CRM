export interface MentionColleague {
  id: string
  name: string
  email: string | null
  /** Background of the initials circle; neutral without one. */
  color?: string
  jobTitle?: string | null
}

export type MentionSegment =
  | { kind: 'text'; text: string }
  /** `matched` is the text as found, including the `@`; it may differ from the name in spacing or accents. */
  | { kind: 'mention'; colleague: MentionColleague; matched: string }

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Dynamics may hand names back with other whitespace or composed/decomposed accents. */
export const canonicalName = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ')

// Between the words of a name: spaces, or spaces around ONE line break. No two quantifiers can
// take the same character, so matching stays linear.
const NAME_GAP = '(?:[^\\S\\r\\n]*(?:\\r\\n?|\\n)[^\\S\\r\\n]*|[^\\S\\r\\n]+)'

const namePattern = (name: string) =>
  Array.from(new Set([name.normalize('NFC'), name.normalize('NFD')]))
    .map((form) => form.split(/\s+/).map(escapeRegex).join(NAME_GAP))
    .join('|')

// What may stand directly before and after a tag.
const TAG_START = `(?<=^|[\\s(\\[{"'])`
const TAG_END = '(?![\\p{L}\\p{N}\\p{M}_-])'

const buildMentionRegex = (names: string[]) =>
  new RegExp(`${TAG_START}@(${names.map(namePattern).join('|')})${TAG_END}`, 'gu')

/** Whether a tag directly after this text would be found. */
export const startFits = new RegExp(`${TAG_START}$`, 'u')
const endFits = new RegExp(`^${TAG_END}`, 'u')

/** A tag as it is saved: with a space where the text next to it would keep `splitMentions` from finding it again. */
export const mentionToText = (name: string, before: string, after: string) =>
  `${startFits.test(before) ? '' : ' '}@${name}${endFits.test(after) ? '' : ' '}`

interface Matcher {
  byName: Map<string, MentionColleague>
  regex: RegExp
}
const matchers = new WeakMap<MentionColleague[], Matcher>()

/** Building the pattern costs far more than using it, so it is kept per list; lists are never changed in place. */
function matcherFor(colleagues: MentionColleague[]): Matcher {
  const known = matchers.get(colleagues)
  if (known) return known

  const byName = new Map<string, MentionColleague>()
  for (const c of colleagues) if (!byName.has(canonicalName(c.name))) byName.set(canonicalName(c.name), c)

  // longest first so "Tom Stevens-Jones" beats "Tom Stevens"
  const names = Array.from(byName.keys()).sort((a, b) => b.length - a.length)
  const matcher = { byName, regex: buildMentionRegex(names) }
  matchers.set(colleagues, matcher)
  return matcher
}

export function splitMentions(text: string, colleagues: MentionColleague[]): MentionSegment[] {
  if (colleagues.length === 0 || !text.includes('@')) return [{ kind: 'text', text }]

  const { byName, regex } = matcherFor(colleagues)
  regex.lastIndex = 0 // shared between calls

  const segments: MentionSegment[] = []
  let last = 0
  for (let m = regex.exec(text); m; m = regex.exec(text)) {
    const colleague = byName.get(canonicalName(m[1]))
    if (!colleague) continue
    if (m.index > last) segments.push({ kind: 'text', text: text.slice(last, m.index) })
    segments.push({ kind: 'mention', colleague, matched: m[0] })
    last = m.index + m[0].length
  }
  if (last < text.length) segments.push({ kind: 'text', text: text.slice(last) })
  return segments.length > 0 ? segments : [{ kind: 'text', text }]
}

/** Elements whose text the read-only view never shows. */
export const HIDDEN_TAGS = 'script style title template noscript iframe object textarea select'.split(' ')

/** Tags are matched per text node, so text in separate blocks is never glued together. */
export function textNodesOf(body: HTMLElement): Text[] {
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text)
  return nodes
}

/** Case-insensitive prefix match at the start of any word of the name, or of the whole name. */
export function filterColleagues(colleagues: MentionColleague[], query: string): MentionColleague[] {
  const q = query.toLowerCase()
  return colleagues.filter(({ name }) => {
    const full = name.toLowerCase()
    // at the start of any word, so "ait h" and "hamou" both find "Warda Ait Hamou"
    return full.startsWith(q) || new RegExp(`[\\s-]${escapeRegex(q)}`).test(full)
  })
}

const mentionSpanHtml = (c: MentionColleague) =>
  `<span data-type="mention" data-id="${escapeHtml(c.id)}" data-label="${escapeHtml(c.name)}"></span>`

export function plainTextToEditorHtml(text: string, colleagues: MentionColleague[]): string {
  // match on the whole text: a name wrapped over a line is still one mention
  const lines = ['']
  for (const s of splitMentions(text, colleagues)) {
    if (s.kind === 'mention') {
      lines[lines.length - 1] += mentionSpanHtml(s.colleague)
      continue
    }
    const [first, ...rest] = s.text.split(/\r\n?|\n/)
    lines[lines.length - 1] += escapeHtml(first)
    for (const line of rest) lines.push(escapeHtml(line))
  }
  return lines.map((line) => `<p>${line}</p>`).join('')
}

export function richHtmlToEditorHtml(html: string, colleagues: MentionColleague[]): string {
  if (colleagues.length === 0) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')

  let changed = false
  for (const node of textNodesOf(doc.body)) {
    // the editor only allows text in code blocks
    if (node.parentElement?.closest('pre')) continue
    const segments = splitMentions(node.data, colleagues)
    if (segments.length === 1 && segments[0].kind === 'text') continue
    changed = true
    const frag = doc.createDocumentFragment()
    for (const s of segments) {
      if (s.kind === 'text') {
        frag.append(doc.createTextNode(s.text))
      } else {
        const span = doc.createElement('span')
        span.setAttribute('data-type', 'mention')
        span.setAttribute('data-id', s.colleague.id)
        span.setAttribute('data-label', s.colleague.name)
        frag.append(span)
      }
    }
    node.replaceWith(frag)
  }
  // untouched html must stay byte-identical (no DOM re-serialization)
  return changed ? doc.body.innerHTML : html
}

export function editorHtmlToRichHtml(html: string): string {
  if (!html.includes('data-type="mention"')) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
  // in document order, so a tag directly before this one is text by now; only text in the same element is matched along
  const textOf = (node: Node | null) => (node?.nodeType === Node.TEXT_NODE ? (node.textContent ?? '') : '')
  doc.querySelectorAll('span[data-type="mention"]').forEach((span) => {
    const name = span.getAttribute('data-label') ?? ''
    span.replaceWith(doc.createTextNode(mentionToText(name, textOf(span.previousSibling), textOf(span.nextSibling))))
  })
  return doc.body.innerHTML
}
