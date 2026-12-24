import type { StickerName } from '../components/bee/stickers';

/** One panel of a trick: what the bee says, numbered steps under it, a small note. */
export type Beat = { bee: StickerName; say?: string; steps?: string[]; /** The number of the first step (a list that runs on from the panel before). */ from?: number; note?: string };
export type Comic = { title?: string; beats: Beat[] };

/** Words that open a new thought in Thai, which has no full stops. The second list also joins words inside one thought. */
const TURN = /^(\*\*)?(แต่|ส่วน|เพราะ|เช่น|ถ้า|ดังนั้น|แล้ว|ข้อสอบ|คำตอบ|พร้อม|เมื่อ|เวลา|ช่วยจำ|ประโยคหลัง|ห้าม|อย่า)/;
const SOFT = /^(\*\*)?(จึง|โดย|ให้|ต้อง|ทุก|และ|รวม|ช่วย)/;
/** A thought never ends on these. */
const OPEN_END = /(คือ|เป็น|มี|ว่า|กับ|และ|หรือ|ของ|เช่น|จาก|ได้|ให้|ที่|แต่|ๆ|·|\+|-|=|>)$/;
const THAI = /[฀-๿]/;

/** Where a text may be cut: a space outside **...**, brackets and quotes. `cost`: how much it hurts there. */
function cuts(text: string): { at: number; cost: number }[] {
  const out: { at: number; cost: number }[] = [];
  let bold = false;
  let depth = 0;
  let quote = false;
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('**', i)) {
      bold = !bold;
      i++;
      continue;
    }
    const c = text[i]!;
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (c === '"') quote = !quote;
    if (c !== ' ' || bold || depth || quote) continue;
    const next = text.slice(i + 1);
    const before = text.slice(0, i).replace(/\*+$/, '');
    if (OPEN_END.test(before)) continue;
    if (/[!?]$/.test(before)) out.push({ at: i, cost: 0 });
    else if (TURN.test(next)) out.push({ at: i, cost: 0.12 });
    else if (SOFT.test(next)) out.push({ at: i, cost: 0.35 });
    else if (THAI.test(next.replace(/^\*+/, '')[0] ?? '') && THAI.test(before.slice(-1))) out.push({ at: i, cost: 0.45 });
  }
  return out;
}

/** The text in `n` parts of about the same length, cut where a thought turns. Fewer parts when it has no good cut. */
export function splitThoughts(text: string, n: number): string[] {
  const t = text.trim();
  if (n < 2) return [t];
  const at = cuts(t);
  const len = (s: string) => s.replace(/\*\*/g, '').length;
  const total = len(t);
  let best: { score: number; parts: string[] } | null = null;
  const tryParts = (parts: string[], cost: number) => {
    if (parts.some((p) => len(p) < 10)) return;
    const uneven = parts.reduce((m, p) => m + Math.abs(len(p) / total - 1 / n), 0);
    const score = cost + uneven;
    if (!best || score < best.score) best = { score, parts };
  };
  for (const [i, a] of at.entries()) {
    if (n === 2) tryParts([t.slice(0, a.at), t.slice(a.at + 1)], a.cost);
    else for (const b of at.slice(i + 1)) tryParts([t.slice(0, a.at), t.slice(a.at + 1, b.at), t.slice(b.at + 1)], a.cost + b.cost);
  }
  const found = best as { score: number; parts: string[] } | null;
  // Two clean panels read better than three that break a sentence.
  return found && (n === 2 || found.score < 0.95) ? found.parts.map((p) => p.trim()) : splitThoughts(t, n - 1);
}

/** A list written in one line: (1) … (2) …, 1) … 2) …, • … • …, a → b → c. The words before it, then its items. */
function listIn(text: string): { lead: string; steps: string[] } | null {
  const numbers: { from: number; to: number }[] = [];
  for (const m of text.matchAll(/\s*(?:[•→]\s*)?(?:(?<!_)\((\d{1,2})\)|(?<![^\s•→])(\d{1,2})\))\s*/g)) {
    // Only 1, 2, 3 in order: "(26 - 20)" is a sum, not a list.
    if (Number(m[1] ?? m[2]) === numbers.length + 1) numbers.push({ from: m.index, to: m.index + m[0].length });
  }
  if (numbers.length > 1) return whole({ lead: text.slice(0, numbers[0]!.from), steps: numbers.map((n, i) => text.slice(n.to, numbers[i + 1]?.from)) });
  for (const mark of [' → ', ' • ', ' | ']) {
    // "ถ้าอาจารย์ทำ → ต้องใช้ …": that arrow means "then", not the next step.
    if (!text.includes(mark) || / → (\*\*)?ต้อง/.test(text)) continue;
    const parts = text.replace(/^\s*•\s*/, '').split(mark);
    // "ให้หายใจ 2 รอบ: สูดเข้า → กลั้น": what comes before the colon belongs to the whole list.
    const m = /^(.*[^\d][:：])\s+(.+)$/s.exec(parts[0]!);
    if (m && even(m[1]!)) return whole({ lead: m[1]!, steps: [m[2]!, ...parts.slice(1)] });
    if (parts.length > 2) return whole({ lead: '', steps: parts });
  }
  return null;
}
const even = (s: string) => (s.match(/\*\*/g)?.length ?? 0) % 2 === 0;
/** A bold run that spans a cut is opened and closed again on both sides. */
function whole(l: { lead: string; steps: string[] }): { lead: string; steps: string[] } {
  let open = false;
  const [lead, ...steps] = [l.lead, ...l.steps].map((p) => {
    let s = open ? `**${p}` : p;
    open = !even(s);
    if (open) s = `${s}**`;
    return s.trim().replace(/^\*\*\*\*|\*\*\*\*$/g, '').trim();
  });
  return { lead: lead!, steps: steps.filter(Boolean) };
}

/**
 * A ทริก or จุดระวัง as three comic panels (L, 2026-12-24, pick A). The words are the lesson's own, in the
 * lesson's order, all of them: a first version that cut them short was refused. A tip too short to
 * break up stays in one panel.
 */
export function comicOf(given: string, warn = false): Comic {
  let text = given.replace(/^\s*ทริก\s*[:：]\s*/, '').trim();
  const bees: [StickerName, StickerName, StickerName] = warn ? ['bee-dizzy', 'bee-point', 'bee-thumbs-up'] : ['bee-thinking', 'bee-point', 'bee-flex'];
  const head = /^\*\*([^*]+)\*\*\s*[:：]\s*/.exec(text);
  const title = head?.[1]!.trim();
  if (head) text = text.slice(head[0].length);
  text = text.replace(/^\s*•\s*(?!.* • )/s, '');
  const out = (beats: Omit<Beat, 'bee'>[]): Comic => ({ ...(title ? { title } : {}), beats: beats.map((b, i) => ({ bee: beats.length === 1 ? (warn ? 'bee-point' : 'bee-lightbulb') : bees[i]!, ...b })) });

  const list = listIn(text);
  if (list) {
    const { lead, steps } = list;
    const half = Math.ceil(steps.length / 2);
    const rest = [{ steps: steps.slice(0, half) }, ...(steps.length > 1 ? [{ steps: steps.slice(half), from: half + 1 }] : [])];
    if (lead) return lead.length > 160 ? out([...splitThoughts(lead, 2).map((say) => ({ say })), { steps }].slice(0, 3)) : out([{ say: lead }, ...rest]);
    const third = Math.ceil(steps.length / 3);
    return steps.length < 3 ? out(rest) : out([0, 1, 2].map((i) => ({ steps: steps.slice(i * third, (i + 1) * third), from: i * third + 1 })).filter((b) => b.steps.length));
  }
  return out(splitThoughts(text, text.length < 45 ? 1 : 3).map((say) => ({ say })));
}
