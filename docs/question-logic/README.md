# Question-Creation Logic & Method Catalogues (ภาค ก)

เอกสารชุดนี้กำหนดกติกาสร้างข้อสอบและแคตตาล็อกวิธีทำสำหรับข้อสอบ **ครูผู้ช่วย ภาค ก** (Issue #67) โดย **ตัวอย่างทั้งหมดแต่งขึ้นใหม่ 100%** เปิดเผยสู่สาธารณะได้อย่างปลอดภัย ไม่มีข้อความหรือรูปภาพที่คัดลอกจากหนังสือพาณิชย์ และทุกข้อคำนวณ/ตรวจทานด้วยสคริปต์อัตโนมัติ

> [!IMPORTANT]
> ดูคู่มือ OCR ส่วนตัวสำหรับหนังสืออ้างอิงที่ `docs/question-logic/PRIVATE_OCR_RUNBOOK.md` (ไฟล์แยกต่างหาก) ห้ามนำภาพสแกน หรือข้อความ OCR จากหนังสือที่มีลิขสิทธิ์เข้ามาในโฟลเดอร์ `docs/` หรือ `content/` โดยเด็ดขาด

## กติกาทั้ง 11 ข้อ (Agreed Rules — Issue #67)

| ข้อ | กติกา | การบังคับใช้ในแคตตาล็อกนี้ |
|---|---|---|
| 1 | **Method catalogue per question type** — แยกประเภทและวิธีทำอย่างยืดหยุ่นและครอบคลุม | ทุกไฟล์ JSON มี `methods[]` พร้อม `pattern`, `whenToUse`, `commonMistakes` |
| 2 | **One own example per method** — 1 ตัวอย่างที่แต่งเองต่อ 1 วิธี พร้อมตัวเลือก 4 ข้อ (ก/ข/ค/ง) และตรวจคำนวณอิสระ | ทุก `method` ใน `methods[]` มีอย่างน้อย 1 ข้อใน `questions[]` และกลุ่มคณิตมี `verify` ที่รันตรวจด้วยโค้ด |
| 3 | **Combine methods** — มีข้อที่ผสมตั้งแต่ 2 วิธี/บทเรียนขึ้นไป | ข้อที่มี `kind: "combined"` และ `methodIds.length >= 2` |
| 4 | **Chained questions** — ข้อเชื่อม 2 บทเรียน (ขั้นที่ 1 ใช้บทเรียน D → ได้ผลลัพธ์กลาง → ขั้นที่ 2 ใช้บทเรียน F) เฉลยต้องแสดงทั้ง 2 ขั้นและระบุชื่อทั้ง 2 บทเรียน | ข้อที่มี `kind: "chained"`, `lessonIds.length >= 2`, `chain.step1` + `chain.step2` |
| 5 | **Re-skin word problems** — คงโครงสร้างคณิตเดิม แต่เปลี่ยนบริบท หน่วย และตัวเลข | ข้อที่มี `kind: "reskin"` และ `reskin: { seedId, keptStructure, changedElements }` |
| 6 | **3 variants per seed question** — คณิต: (1) เปลี่ยนตัวเลข/รูป (2) เปลี่ยนสิ่งที่ถาม/คำนาม (3) เพิ่มเรื่องราวยาวขึ้น/ย้ายช่องว่าง; อังกฤษ: (1) เปลี่ยนรูปไวยากรณ์ (2) เปลี่ยนประธาน/กริยา (3) ย้ายช่องว่าง | ฟิลด์ `variants[]` จำนวน 3 รูปแบบต่อข้อตั้งต้น (`variantNumber` 1, 2, 3) |
| 7 | **Named real mistakes for distractors** — ตัวลวงทุกตัวต้องผูกกับความผิดพลาดจริงที่ตั้งชื่อได้ ห้ามสุ่มตัวเลข | `distractors[]` มีครบ 3 รายการ (ทุก index ที่ไม่ใช่ `answerIndex`) พร้อม `mistakeType` และ `mistakeReason` |
| 8 | **Rotating answer position** — กระจายคำตอบ ก/ข/ค/ง ให้สมดุลในทุกแคตตาล็อก | Validator บังคับ `max(count) - min(count) <= 1` ในทุกไฟล์ |
| 9 | **Uniqueness & hygiene check** — ห้ามโจทย์/ตัวเลือกซ้ำ ห้ามโคลนเทมเพลต ห้ามมีข้อความค้างจากเครื่องมือ | Validator ตรวจ duplicate ID/stem/choices, token overlap, และ marker อย่าง `TODO`/`FIXME`/`PLACEHOLDER` |
| 10 | **Full sets only** — ชุดฝึกย่อยรายวิชาต้องตัด (slice) มาจากชุดเต็ม | ระบุ `setSlicingRule` ในแต่ละแคตตาล็อก และใช้โครงสร้าง `content/kru/sets.json` (`a-full-1` → รายวิชา) |
| 11 | **Ethics dual view** — เนื้อหาจรรยาบรรณ/กฎหมายต้องมีทั้งอ้างอิงฉบับเต็มทางการและฉบับสรุปกระชับ | ใน `laws-ethics.json` ทุกข้อมีทั้ง `fullOfficialRef` (ชื่อ พ.ร.บ./มาตรา/แหล่งทางการ) และ `summary` |

## รายการไฟล์แคตตาล็อก

| ไฟล์ JSON | คู่มือ Markdown | วิชา (`subjectId`) | ขอบเขตหลัก |
|---|---|---|---|
| [maths-series.json](maths-series.json) | [maths-series.md](maths-series.md) | `a-analysis` | 26 วิธีอนุกรมตัวเลข/เศษส่วน/ทศนิยม/ตัวอักษร + 2 ข้อผสม (28 ข้อ) |
| [maths-word-problems.json](maths-word-problems.json) | [maths-word-problems.md](maths-word-problems.md) | `a-analysis` | โจทย์ปัญหา 8 วิธี + re-skin + 3-variant + 3 ข้อเชื่อม 2 บทเรียน (12 ข้อ) |
| [reasoning.json](reasoning.json) | [reasoning.md](reasoning.md) | `a-analysis` | เงื่อนไขสัญลักษณ์ ตารางข้อมูล อุปมาอุปไมย ตรรกศาสตร์/เงื่อนไขภาษา Venn/เซต + ข้อเชื่อม (8 ข้อ) |
| [thai.json](thai.json) | [thai.md](thai.md) | `a-analysis` | เรียงลำดับประโยค ใจความสำคัญ บทความสั้น/ยาว ราชาศัพท์ การใช้คำ อุปมาอุปไมย สำนวน (8 ข้อ) |
| [english.json](english.json) | [english.md](english.md) | `a-english` | Grammar (พร้อม 3-variant) Vocabulary/Context Conversation Reading (8 ข้อ) |
| [laws-ethics.json](laws-ethics.json) | [laws-ethics.md](laws-ethics.md) | `a-teacher` | 5 มุมคำถาม (ตัวเลข ขอบเขต จับคู่ ข้อใดผิด สถานการณ์) อ้างอิงราชกิจจาฯ/คุรุสภา/สพฐ. เท่านั้น (8 ข้อ) |

## โครงสร้าง JSON (Schema v1)

```ts
interface CatalogueFile {
  schemaVersion: 1;
  catalogueId: string;
  title: string;
  subjectId: string;        // ตรงกับ KRU_CATALOG (a-analysis | a-english | a-teacher)
  partId: 'a';
  description: string;
  sourcePolicy: string;
  rulesCovered: number[];
  setSlicingRule?: { fullSetSource: string; perSubjectNote: string };
  methods: {
    id: string;
    name: string;
    nameEn?: string;
    category: string;
    pattern: string;
    whenToUse: string;
    commonMistakes: string[];
  }[];
  questions: {
    id: string;
    kind: 'single' | 'combined' | 'chained' | 'reskin';
    methodIds: string[];
    subjectId: string;
    topicId: string;
    lessonIds: string[];
    questionAngle?: 'number' | 'domain' | 'match' | 'which-is-wrong' | 'scenario';
    prompt: string;
    choices: [string, string, string, string];
    answerIndex: 0 | 1 | 2 | 3; // 0=ก, 1=ข, 2=ค, 3=ง
    distractors: { choiceIndex: number; mistakeType: string; mistakeReason: string }[];
    explanation: string;
    steps: string[];
    calc?: string[];
    chain?: {
      step1: { lessonId: string; methodId: string; intermediate: string; note: string };
      step2: { lessonId: string; methodId: string; finalAnswer: string; note: string };
    };
    verify?: {
      type: 'expr' | 'sequence' | 'fraction' | 'letter-sequence';
      expr?: string;
      sequence?: number[];
      blankIndex?: number;
      expectedNumber?: number;
      tolerance?: number;
      expectedText?: string;
      formulaNote: string;
      distractorExprs?: Record<string, string>;
    };
    reskin?: { seedId: string; keptStructure: string; changedElements: string[] };
    variants?: { variantNumber: 1 | 2 | 3; kind: string; rule: string; exampleStem: string }[];
    fullOfficialRef?: {
      lawTitle: string;
      section: string;
      source: 'royal-gazette' | 'ksp' | 'obec' | 'ocsc' | 'opdc';
      url?: string;
      summaryNote: string;
    };
    summary?: string;
  }[];
}
```

## สถาปัตยกรรม Generator (Next Step)

1. **Seed Selection** — เลือก `methodId` และระดับความยากจากแคตตาล็อก (หรือเลือกคู่บทเรียนสำหรับ `combined`/`chained`)
2. **Parametric Instantiation & Re-skin** — แทนค่าพารามิเตอร์/บริบทโดยคุมให้คำตอบเป็นเลขลงตัวและตัวลวงไม่ชนกัน
3. **Distractor Computation** — คำนวณตัวเลือกผิดจากสูตร `mistakeType` ของวิธีนั้น (เช่น `forgot-plus-1`, `repeated-last-diff`, `used-wrong-subseries`)
4. **Answer Position Rotation** — จัดลำดับตัวเลือก ก/ข/ค/ง แบบสมดุลทั่วทั้งชุด
5. **Independent Verification** — รัน `verify-question-catalogues.ts` (ใช้ recursive-descent parser ที่ไม่เรียก `eval` หรือ `new Function`) เพื่อยืนยันคณิตศาสตร์ ตัวเลือกซ้ำ ตำแหน่งเฉลย และความสะอาดของข้อความ
6. **Full Set Assembly & Slicing** — ประกอบชุดเต็ม (`a-full-N`) ก่อน แล้วจึง slice เป็นชุดรายวิชา (`a-analysis-N`, `a-english-N`, `a-teacher-N`)

## คำสั่งตรวจสอบ

```bash
bun run scripts/verify-question-catalogues.ts
bun test scripts/verify-question-catalogues.test.ts
bun run typecheck
```

## Owner Review Checklist

- [ ] ตรวจความครบถ้วนของวิธีทำเทียบกับโครงสร้างข้อสอบ ภาค ก (ไม่ต้องคัดลอกเนื้อหาหนังสือ)
- [ ] ตรวจภาษากับความชัดเจนของคำอธิบาย (เฉลย) และเหตุผลของตัวลวงในทุกข้อ
- [ ] สำหรับ `laws-ethics.json` ตรวจเทียบเลขมาตรา/ตัวเลข/ขอบเขตกับราชกิจจานุเบกษา คุรุสภา และ สพฐ. ฉบับล่าสุดก่อนนำไปใช้จริง
- [ ] ตรวจว่าไม่มีชื่อบุคคลจริง เครื่องหมายการค้า หรือข้อความจากหนังสือพาณิชย์หลุดเข้ามา
- [ ] อนุมัติการเปิดใช้ชุดข้อสอบเต็ม (`a-full-N`) ที่ slice เป็นชุดรายวิชาตามกติกาข้อ 10
