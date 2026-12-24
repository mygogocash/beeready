import { type KruReviewItem, type MathRun, type Question, mathRuns, sayMath, stripHighlights } from '@beeready/shared';
import { Fragment, type ReactNode } from 'react';
import { Platform, Text as RNText, Pressable, View } from 'react-native';

import { Card, Highlight, Pop, Shake, StatusTag, Text, type TextTone, type TextVariant, type TextWeight, color, textClass } from '@/components/bee';
import { drawMath, mathText, spoken } from '@/components/math-text';
import { spaceActivates } from '@/components/bee/keys';
import { CHOICE_LETTERS } from '@/components/question';
import { SaveButton } from '@/components/kru/save-button';
import { Diagram } from '@/components/kru/diagram';
import { keepEquations } from '@/components/kru/equation';
import { useLessonMarks } from '@/lib/read-mode';

/** A highlighter stroke behind the lower half of the words (native: a pale background). */
const STROKE = (Platform.OS === 'web' ? { backgroundImage: 'linear-gradient(transparent 52%, #FFE58F 52%, #FFE58F 92%, transparent 92%)' } : { backgroundColor: '#FFF1C2' }) as object;
/** A whole sentence is not a key word: it stays bold only, or the page turns yellow. */
const STROKE_MAX = 40;

/**
 * Text with **key term** markup: the term is bold on a honey highlight (same size as the text). In a
 * lesson the learner picks (lib/read-mode): bold only, or a soft highlighter stroke. `stroke: false`
 * keeps a lesson table bold only in both. The side padding never changes, so switching does not move
 * a word away from handwriting on the page.
 */
export function KruRichText({ text, variant = 'body', className = '', testID, stroke = true }: { text: string; variant?: TextVariant; className?: string; testID?: string; stroke?: boolean }) {
  const mode = useLessonMarks();
  const cls = `${textClass(variant)} ${className}`;
  const runs = mathRuns(text);
  return (
    <Text variant={variant} className={className} testID={testID} {...spoken(stripHighlights(text), runs.some((r) => r.parts.some((p) => typeof p !== 'string')))}>
      {runs.map((run, i) =>
        run.highlight ? (
          <RNText key={i} className={`rounded px-1 font-bold ${mode ? '' : 'bg-hive-500'}`} style={mode === 'mark' && stroke && runLength(run) <= STROKE_MAX ? STROKE : undefined} testID={mode ? 'key-term' : undefined}>
            {drawMath(run.parts, `${cls} font-bold`)}
          </RNText>
        ) : (
          <Fragment key={i}>{drawMath(run.parts, cls)}</Fragment>
        ),
      )}
    </Text>
  );
}

const runLength = (run: MathRun) => run.parts.reduce((n, p) => n + (typeof p === 'string' ? p.length : p.top.length + p.bottom.length + 1), 0);

/** Plain content text (no ** marks) in the kit's Text, with its fractions stacked. */
export function MathText({ text, variant = 'body', weight, tone, className = '' }: { text: string; variant?: TextVariant; weight?: TextWeight; tone?: TextTone; className?: string }) {
  return <Text variant={variant} weight={weight} tone={tone} className={className} {...mathText(text, `${textClass(variant, tone, weight)} ${className}`)} />;
}

/** Label & tint for a question's difficulty level (1-2 easy, 3 medium, 4-5 hard). */
export function difficultyMeta(difficulty: Question['difficulty']): { label: string; bg: string; border: string } | null {
  if (difficulty === undefined || difficulty === null) return null;
  if (difficulty <= 2) return { label: 'ง่าย', bg: '#D7F0E0', border: color.success };
  if (difficulty === 3) return { label: 'กลาง', bg: color.cream, border: color.honey700 };
  return { label: 'ยาก', bg: '#FBE0E1', border: color.danger };
}

/** Subtle Thai difficulty pill shown when `difficulty` (1-5) is present. */
export function DifficultyPill({ difficulty, testID }: { difficulty?: Question['difficulty']; testID?: string }) {
  const meta = difficultyMeta(difficulty);
  if (!meta) return null;
  return (
    <View
      testID={testID}
      accessibilityLabel={`ระดับความยาก ${meta.label}`}
      style={{ backgroundColor: meta.bg, borderColor: meta.border }}
      className="self-start rounded-full border px-2.5 py-0.5"
    >
      <Text variant="caption" weight="bold" tone="ink">
        {`ระดับ${meta.label}`}
      </Text>
    </View>
  );
}

/** Post-submit / card-back legal reference and amber trap-note callouts. */
export function ReviewCallouts({ refRule, trapNote, idPrefix }: { refRule?: string; trapNote?: string; idPrefix?: string }) {
  const rule = refRule?.trim();
  const trap = trapNote?.trim();
  if (!rule && !trap) return null;
  return (
    <View className="mt-2 gap-2">
      {rule ? (
        <View
          testID={idPrefix ? `review-ref-rule-${idPrefix}` : undefined}
          className="gap-1 rounded-[14px] border border-cocoa-200 bg-white px-3.5 py-2.5"
        >
          <Text variant="caption" weight="bold" tone="cocoa">
            อ้างอิงกฎหมาย/หลักการ
          </Text>
          <KruRichText variant="small" text={rule} />
        </View>
      ) : null}
      {trap ? (
        <View
          testID={idPrefix ? `review-trap-note-${idPrefix}` : undefined}
          className="gap-1 rounded-[14px] border-[1.5px] border-warning bg-[#FFF4D6] px-3.5 py-2.5"
        >
          <Text variant="caption" weight="bold" tone="ink">
            จุดระวัง/ข้อควรจำ
          </Text>
          <KruRichText variant="small" text={trap} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Older questions keep a table or numbered statements in one line with " | " between the parts.
 * Turned back into a table (every part is "name: column=value, ...") or one statement per line.
 */
export function splitPiped(prompt: string): { lead: string; table?: { header: string[]; rows: string[][] }; lines?: string[]; ask: string } | null {
  if (!/\s\|\s/.test(prompt)) return null;
  const parts = prompt.split(/\s*\|\s+/).map((x) => x.trim());
  const tail = parts.pop()!;
  const cut = tail.lastIndexOf(' — ');
  const ask = cut < 0 ? '' : tail.slice(cut + 3).trim();
  parts.push(cut < 0 ? tail : tail.slice(0, cut).trim());
  const lead = parts.shift()!;
  const cells = parts.map((x) => /^([^=]+?):\s*(.+=.+)$/.exec(x)).map((m) => (m ? { name: m[1]!, kv: m[2]!.split(/,\s+/).map((y) => y.split('=')) } : null));
  if (cells.length > 1 && cells.every((c) => c && c.kv.every((y) => y.length === 2)))
    return { lead: lead.replace(/^จากข้อมูล\s*/, ''), table: { header: ['', ...cells[0]!.kv.map((y) => y[0]!)], rows: cells.map((c) => [c!.name, ...c!.kv.map((y) => y[1]!)]) }, ask };
  const [head, ...more] = lead.split(/(?=\[เงื่อนไข \d\])|(?=ข้อความ \(1\))/).map((x) => x.replace(/\s+และ\s*$/, '').trim());
  return { lead: head!.replace(/:$/, ''), lines: [...more, ...parts], ask };
}

/** The question: optional difficulty pill, passage, table, then the prompt (bold key words). */
export function KruQuestionBody({ question: given, testID = 'question', variant = 'lead' }: { question: Question; testID?: string; variant?: TextVariant }) {
  const piped = given.table ? null : splitPiped(given.prompt);
  const question: Question = piped?.table ? { ...given, table: { caption: piped.lead, ...piped.table }, prompt: piped.ask } : given;
  if (piped?.lines)
    return (
      <View className="gap-4" testID={testID}>
        <DifficultyPill difficulty={given.difficulty} testID={`${testID}-difficulty`} />
        <KruRichText text={piped.lead} variant={variant} testID={`${testID}-prompt`} />
        <View className="gap-2.5 border-l-[3px] border-hive-500 pl-4">
          {piped.lines.map((l) => (
            <KruRichText key={l} text={l} variant={variant} />
          ))}
        </View>
        {piped.ask ? <KruRichText text={piped.ask} variant={variant} /> : null}
      </View>
    );
  return (
    <View className="gap-4" testID={testID}>
      {question.difficulty !== undefined ? (
        <DifficultyPill difficulty={question.difficulty} testID={`${testID}-difficulty`} />
      ) : null}
      {question.passage ? (
        <View className="rounded-[18px] border border-cocoa-200 bg-white p-4">
          <MathText variant={variant === 'question' ? 'choice' : 'body'} text={question.passage} />
        </View>
      ) : null}
      {question.table ? (
        <View className="overflow-hidden rounded-[18px] border-[1.5px] border-cocoa-900 bg-white">
          {question.table.caption ? (
            <MathText variant="small" weight="bold" className="bg-hive-200 px-3 py-2" text={question.table.caption} />
          ) : null}
          <View className="flex-row border-b border-cocoa-900 bg-hive-200">
            {question.table.header.map((h, i) => (
              <MathText key={i} variant="small" weight="bold" className={piped && i === 0 ? 'flex-[1.7] py-2 pl-3' : 'flex-1 px-1 py-2 text-center'} text={h} />
            ))}
          </View>
          {question.table.rows.map((row, r) => (
            <View key={r} className="flex-row border-t border-cocoa-200">
              {row.map((cell, c) => (
                <MathText key={c} variant="small" className={piped && c === 0 ? 'flex-[1.7] py-2 pl-3' : 'flex-1 px-1 py-2 text-center'} text={cell} />
              ))}
            </View>
          ))}
        </View>
      ) : null}
      <KruRichText text={question.prompt} variant={variant} testID={`${testID}-prompt`} />
    </View>
  );
}

/**
 * Text-only choices (test design 5): Thai letter, then the words; the picked one gets a sky tag.
 * After scoring, the right choice is green and the learner's wrong one red and struck through, and
 * the เฉลย sits under them.
 */
export function ChoiceList({
  question,
  choice,
  onChoose,
  review,
  showExplanation = true,
  inline = false,
  large = false,
}: {
  question: Question;
  choice: number | null | undefined;
  onChoose?: (i: number) => void;
  review?: KruReviewItem;
  showExplanation?: boolean;
  /** The exam page: choices in the big exam size, each row a full 52px target. */
  large?: boolean;
  /** The lesson's ลองทำ list: a smaller size, and the two answer boxes once it is scored. */
  inline?: boolean;
}) {
  if (inline && review)
    return (
      <View className="mt-1">
        <AnswerBoxes question={question} review={review} />
        {showExplanation ? <Explanation question={question} review={review} bare /> : null}
      </View>
    );
  return (
    <View className="gap-1">
      <View className={inline ? 'gap-0' : large ? 'gap-2' : 'gap-1'} accessibilityRole="radiogroup" accessibilityLabel={sayMath(stripHighlights(question.prompt))}>
      {question.choices.map((c, i) => {
        const picked = choice === i;
        const right = review && review.answerIndex === i;
        const wrongPick = review && picked && !review.correct;
        const bg = !review && picked ? color.sky100 : right ? '#D7F0E0' : wrongPick ? '#FBE0E1' : 'transparent';
        return (
          <Pressable
            key={i}
            accessibilityRole="radio"
            accessibilityState={{ checked: picked, disabled: !onChoose }}
            aria-checked={picked}
            disabled={!onChoose}
            onPress={() => onChoose?.(i)}
            {...spaceActivates(() => onChoose?.(i), !onChoose)}
            testID={`choice-${question.id}-${i}`}
            className={`${large ? 'min-h-[52px]' : 'min-h-[44px]'} flex-row items-center rounded-[12px] px-2 active:bg-hive-200 ${inline ? 'gap-1.5' : 'gap-4'}`}
          >
            <Text variant={inline ? 'small' : large ? 'choice' : 'body'} weight="bold" className={inline ? '' : large ? 'w-7' : 'w-6'}>
              {inline ? `${CHOICE_LETTERS[i]}.` : CHOICE_LETTERS[i]}
            </Text>
            <ChoiceMotion pop={!review && picked} shake={!!wrongPick}>
              <View style={{ backgroundColor: bg }} className="flex-shrink rounded-[8px] px-2 py-0.5">
                <MathText variant={inline ? 'small' : large ? 'choice' : 'lead'} weight={picked || right ? 'medium' : 'regular'} className={wrongPick ? 'line-through' : ''} text={c} />
              </View>
            </ChoiceMotion>
            {right ? <StatusTag status="ok" label="คำตอบที่ถูก" /> : null}
            {wrongPick ? <StatusTag status="error" label="ผิด" /> : null}
          </Pressable>
        );
      })}
      </View>
      {review && showExplanation ? <Explanation question={question} review={review} /> : null}
    </View>
  );
}

/** Picking bounces the sky tag a little; the learner's wrong pick shakes once in the เฉลย. */
function ChoiceMotion({ pop, shake, children }: { pop: boolean; shake: boolean; children: ReactNode }) {
  if (shake) return <Shake style={{ flexShrink: 1 }}>{children}</Shake>;
  return (
    <Pop trigger={pop} style={{ flexShrink: 1 }}>
      {children}
    </Pop>
  );
}

function Explanation({ question, review, bare }: { question: Question; review: KruReviewItem; bare?: boolean }) {
  // Maths with worked steps (แผนภาพ, วิธีทำ, คำนวณ): the full เฉลย rows, as on the results page.
  if (review.diagram || review.calc?.length)
    return <ExplanationRows review={review} />;
  return (
    <View className="mt-3 gap-2 border-t border-cocoa-900 pt-3">
      <View className="flex-row gap-3">
        <Highlight size="small">เฉลย</Highlight>
        <KruRichText className="flex-1" variant="small" text={bare ? review.explanation : `${CHOICE_LETTERS[review.answerIndex]}. ${question.choices[review.answerIndex]} — ${review.explanation}`} />
      </View>
      <ReviewCallouts refRule={review.refRule} trapNote={review.trapNote} idPrefix={question.id} />
    </View>
  );
}

/** A question card with its number and choices (lesson ลองทำ quiz, results review). */
export function NumberedQuestion(props: Parameters<typeof ChoiceList>[0] & { n: number; savable?: boolean }) {
  const r = props.review;
  return (
    <Card tone="white" size="card" className="gap-4" style={r ? { backgroundColor: REVIEW_CARD } : undefined} testID={`q-${props.question.id}`}>
      <View className="flex-row gap-4">
        <Text variant="h3" className="w-12">
          {String(props.n).padStart(2, '0')}
        </Text>
        <View className="flex-1">
          <KruQuestionBody question={props.question} testID={`qb-${props.question.id}`} />
        </View>
      </View>
      {r && props.savable ? (
        <View className="md:pl-16">
          <SaveButton kind="question" id={props.question.id} subjectId={props.question.subjectId} />
        </View>
      ) : null}
      <View className="md:pl-16">{r ? <ReviewAnswer question={props.question} review={r} /> : <ChoiceList {...props} />}</View>
    </Card>
  );
}

/** Warm grey of a scored question card (L's pick C): calmer than the cream practice cards. */
const REVIEW_CARD = '#F3EFE9';

/**
 * A scored question in the results: only the right answer and the learner's wrong one (two boxes
 * filling the row, L's pick 3), then the เฉลย as rows: แนวคิด, วิธีทำ, คำนวณ (pick A).
 */
function ReviewAnswer({ question, review }: { question: Question; review: KruReviewItem }) {
  return (
    <View className="gap-1">
      <AnswerBoxes question={question} review={review} />
      <ExplanationRows review={review} />
    </View>
  );
}

/** The right answer and, beside it, the learner's wrong one (L's pick 3). */
function AnswerBoxes({ question, review }: { question: Question; review: KruReviewItem }) {
  const wrong = !review.correct && review.choice !== null ? review.choice : null;
  const box = (label: string, i: number, ok: boolean) => (
    <View
      testID={`${ok ? 'answer-right' : 'answer-wrong'}-${question.id}`}
      style={{ backgroundColor: ok ? '#E8F6EC' : '#FDECEC', borderColor: ok ? '#2E9B57' : '#D9534F' }}
      className="min-w-[120px] flex-1 gap-0.5 rounded-[16px] border-[1.5px] px-4 py-3 md:px-5 md:py-3.5"
    >
      <Text variant="small" weight="bold" tone="muted">
        {label}
      </Text>
      <MathText variant="lead" weight={ok ? 'bold' : 'regular'} tone={ok ? 'ink' : 'danger'} className={ok ? '' : 'line-through'} text={`${CHOICE_LETTERS[i]}. ${question.choices[i]}`} />
    </View>
  );
  return (
    <View className="flex-row gap-3 md:gap-4">
      {box('คำตอบที่ถูก', review.answerIndex, true)}
      {wrong !== null ? box('คุณตอบ', wrong, false) : null}
      {/* Saved questions (บันทึกไว้) come as correct with no choice: only the right answer. */}
      {review.choice === null && !review.correct ? (
        <View className="min-w-[120px] flex-1 justify-center rounded-[16px] border-[1.5px] border-cocoa-200 px-4 py-3 md:px-5 md:py-3.5">
          <Text variant="body" tone="muted">
            ข้อนี้ยังไม่ได้ตอบ
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ExplanationRows({ review }: { review: KruReviewItem }) {
  const rows: [string, ReactNode][] = [['แนวคิด', <KruRichText key="c" variant="body" text={review.explanation} />]];
  if (review.diagram) rows.push(['แผนภาพ', <Diagram key="d" svg={review.diagram} alt="แผนภาพเฉลย" testID="explanation-diagram" />]);
  if (review.steps?.length)
    rows.push([
      'วิธีทำ',
      <View key="s" className="gap-1">
        {review.steps.map((t, i) => (
          <MathText key={i} text={`${i + 1}. ${t}`} />
        ))}
      </View>,
    ]);
  if (review.calc?.length)
    rows.push([
      'คำนวณ',
      <View key="k" className="gap-1">
        {review.calc.map((t, i) => (
          <MathText key={i} text={keepEquations(t)} />
        ))}
      </View>,
    ]);
  return (
    <View className="mt-3 gap-2 border-t border-cocoa-900 pt-4" testID="explanation">
      <Highlight size="small">เฉลย</Highlight>
      {rows.map(([label, body], i) => (
        <View key={label} className={`gap-1 py-2.5 md:flex-row md:gap-4 ${i < rows.length - 1 ? 'border-b border-dashed border-cocoa-200' : ''}`}>
          <Text variant="body" weight="bold" className="md:w-28">
            {label}
          </Text>
          <View className="flex-1">{body}</View>
        </View>
      ))}
    </View>
  );
}

/**
 * One question of the lesson's ลองทำ list (design: one card, numbered rows, choices side by side,
 * a line between rows). The card itself is the caller's.
 */
export function QuizRow(props: Parameters<typeof ChoiceList>[0] & { n: number; last?: boolean }) {
  const r = props.review;
  const { n, last, ...list } = props;
  return (
    <View testID={`q-${props.question.id}`} className={`gap-2 py-4 ${last ? '' : 'border-b border-cocoa-200'}`}>
      <View className="flex-row items-start gap-2">
        <Text variant="body" weight="bold">
          {n}.
        </Text>
        <View className="flex-1">
          <KruQuestionBody question={props.question} testID={`qb-${props.question.id}`} variant="body" />
        </View>
        {r ? <StatusTag status={r.correct ? 'ok' : 'error'} label={r.correct ? 'ถูก' : 'ผิด'} /> : null}
      </View>
      <View className="pl-4">
        <ChoiceList {...list} inline />
      </View>
    </View>
  );
}
