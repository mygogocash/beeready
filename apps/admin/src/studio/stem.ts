/**
 * The question stem is Lexical rich text in Payload. The studio edits it as plain text, one
 * paragraph per line, with **key term** for bold, the same markup the packs use (lib/packs.ts).
 */
import { lexicalText } from '@/lib/packs'

export function textFromStem(stem: unknown): string {
  return lexicalText(stem).replace(/\n+$/, '')
}

const isBold = (part: string) => part.length > 4 && part.startsWith('**') && part.endsWith('**')

const textNodes = (line: string) =>
  line
    .split(/(\*\*.+?\*\*)/g)
    .filter(Boolean)
    .map((part) => ({ type: 'text', version: 1, text: isBold(part) ? part.slice(2, -2) : part, format: isBold(part) ? 1 : 0, detail: 0, mode: 'normal', style: '' }))

export function stemFromText(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  return {
    root: {
      type: 'root',
      version: 1,
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      children: lines.map((line) => ({ type: 'paragraph', version: 1, direction: 'ltr', format: '', indent: 0, textFormat: 0, textStyle: '', children: textNodes(line) })),
    },
  }
}

type Node = { type?: string; format?: unknown; indent?: unknown; style?: unknown; children?: Node[] }

/**
 * True when the studio's plain-text editor can show this stem exactly: paragraphs of text, plain
 * or bold, with no alignment or indent, and no literal `**` (it would be read back as bold markup). Anything else (lists, links, italics, ...) would be lost on save, so the studio leaves
 * such a stem read-only and points to the classic panel.
 */
export function stemIsPlain(stem: unknown): boolean {
  const root = (stem as { root?: Node } | null)?.root
  if (!root) return true
  return (root.children ?? []).every(
    (p) =>
      p.type === 'paragraph' &&
      !p.format &&
      !p.indent &&
      (p.children ?? []).every((t) => t.type === 'linebreak' || (t.type === 'text' && (t.format === 0 || t.format === 1 || t.format == null) && !t.style && !String((t as { text?: unknown }).text ?? '').includes('**'))),
  )
}
