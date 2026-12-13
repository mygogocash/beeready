/**
 * The question stem is Lexical rich text in Payload. The studio edits it as plain text, one
 * paragraph per line, with **key term** for bold, the same markup the packs use (lib/packs.ts).
 */
import { lexicalText } from '@/lib/packs'

export function textFromStem(stem: unknown): string {
  return lexicalText(stem).replace(/\n+$/, '')
}

const textNodes = (line: string) =>
  line
    .split(/(\*\*.+?\*\*)/g)
    .filter(Boolean)
    .map((part) => ({ type: 'text', version: 1, text: part.replaceAll('**', ''), format: part.startsWith('**') && part.endsWith('**') ? 1 : 0, detail: 0, mode: 'normal', style: '' }))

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
