/**
 * AI tutor ("อธิบายเพิ่ม" and "ยกตัวอย่าง"): after a learner has seen a question's answer, the Worker
 * asks Claude to explain it in more depth or to work through a similar example (POST /api/tutor).
 * The text is generated once per question, pack version, kind and prompt version, and shared by
 * every learner.
 */

export const TUTOR_KINDS = ['explain', 'example'] as const;
/** explain = อธิบายเพิ่ม (the idea behind the answer, step by step); example = ยกตัวอย่าง (a similar worked example). */
export type TutorKind = (typeof TUTOR_KINDS)[number];

export function isTutorKind(value: unknown): value is TutorKind {
  return (TUTOR_KINDS as readonly unknown[]).includes(value);
}

/** POST /api/tutor. Answered only for a question whose answer this user has already been shown. */
export interface TutorRequest {
  questionId: string;
  kind: TutorKind;
}

export interface TutorResponse {
  questionId: string;
  kind: TutorKind;
  /** Plain Thai text: paragraphs split by a blank line, "1." steps, "•" bullets, **key terms**. */
  text: string;
}

/** One block of a tutor answer, for rendering. Inline **key terms** stay in `text` (see splitHighlights). */
export type TutorBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'step'; marker: string; text: string }
  | { type: 'bullet'; text: string };

const STEP = /^(\d{1,2}[.)])\s+(.*)$/;
const BULLET = /^[•\-*]\s+(.*)$/;

/**
 * Splits a tutor answer into paragraphs, numbered steps and bullets. Consecutive plain lines form one
 * paragraph and keep their line breaks (an example's choices are one per line); a blank line ends
 * it. Anything else (a heading the model was told not to write, say) is kept as text, so nothing
 * the model wrote is lost.
 */
export function parseTutorText(text: string): TutorBlock[] {
  const blocks: TutorBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
    paragraph = [];
  };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim().replace(/^#{1,6}\s+/, '');
    if (!line) {
      flush();
      continue;
    }
    const step = STEP.exec(line);
    if (step) {
      flush();
      blocks.push({ type: 'step', marker: step[1]!.replace(')', '.'), text: step[2]! });
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      flush();
      blocks.push({ type: 'bullet', text: bullet[1]! });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}
