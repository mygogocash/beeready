import { PORTFOLIO_MAJORS, type PortfolioMajorId, PORTFOLIO_NOTE, PORTFOLIO_SECTIONS, portfolioSection, sectionDone, toggleTick } from '@beeready/shared/kru/portfolio';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { Button, Card, Checkbox, ChoiceChips, ErrorState, Loading, NumberDot, ProgressLine, Sticker, Text, TextField } from '@/components/bee';
import { BackLink, KruPage, SectionTitle, TrialGate } from '@/components/kru/page';
import { useKruMe } from '@/lib/kru-hooks';
import { flushPortfolioDraft, useKruPortfolio } from '@/lib/kru-portfolio';

/** Export = the browser's print to PDF, with a BeeReady watermark and no header/footer. */
const PRINT_CSS = `
[data-testid="portfolio-watermark"] { display: none; }
@media print {
  [data-testid="kru-header"], [data-testid="kru-footer"], [data-testid="kru-toast"], [data-testid^="portfolio-noprint"] { display: none !important; }
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body, #root, #root div { height: auto !important; max-height: none !important; overflow: visible !important; }
  #root div { flex-shrink: 0 !important; }
  #root div[data-testid="portfolio-watermark"] { height: 100vh !important; width: 100vw !important; display: flex !important; position: fixed; inset: 0; z-index: 99; pointer-events: none; align-items: center; justify-content: center; transform: rotate(-30deg); font: 700 64px/1 sans-serif; color: rgba(91,58,46,0.10); letter-spacing: 6px; white-space: nowrap; }
}`;

function usePrintCss() {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = document.createElement('style');
    el.textContent = PRINT_CSS;
    document.head.appendChild(el);
    return () => el.remove();
  }, []);
}

function Bullets({ items, mark }: { items: string[]; mark?: 'num' }) {
  return (
    <View className="gap-3">
      {items.map((t, i) => (
        <View key={t} className="flex-row items-start gap-3">
          {mark === 'num' ? <NumberDot n={i + 1} size={28} /> : <Text variant="body">•</Text>}
          <Text variant="body" className="flex-1">
            {t}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** One portfolio section: what examiners look for, how to make it, a sample, and the learner's checklist and notes. */
export default function PortfolioSectionPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = useKruMe();
  const ownerId = me?.user.id ?? null;
  const ownerRef = useRef(ownerId);
  ownerRef.current = ownerId;
  useEffect(() => () => flushPortfolioDraft(ownerRef.current ?? undefined), []);
  const { progress, update } = useKruPortfolio(ownerId);
  const [major, setMajor] = useState<PortfolioMajorId | 'general'>('general');
  usePrintCss();
  const s = portfolioSection(id ?? '');
  if (!me) return <KruPage testID="portfolio-section"><Loading /></KruPage>;
  if (!me.trial.hasAccess) return <KruPage><TrialGate /></KruPage>;
  if (!s) return <KruPage><BackLink href="/kru/portfolio" /><ErrorState message="ไม่พบหมวดนี้" /></KruPage>;

  const idx = PORTFOLIO_SECTIONS.findIndex((x) => x.id === s.id);
  const next = PORTFOLIO_SECTIONS[idx + 1];
  const done = sectionDone(progress, s);
  const ticked = progress.ticks[s.id] ?? [];
  const majors = PORTFOLIO_MAJORS.filter((m) => s.byMajor?.[m.id]);
  const sample = major === 'general' ? s.example : (s.byMajor?.[major] ?? s.example);

  return (
    <KruPage testID="portfolio-section">
      <View testID="portfolio-watermark">
        <Text variant="h1">BeeReady</Text>
      </View>
      <View testID="portfolio-noprint-back">
        <BackLink href="/kru/portfolio" label="แฟ้มสะสมงาน" />
      </View>
      <Card tone="cocoa" size="panel" className="gap-3">
        <Text variant="caption" tone="honey">
          หมวด {s.order} จาก {PORTFOLIO_SECTIONS.length}
        </Text>
        <Text variant="h2" tone="white">
          {s.title}
        </Text>
        <Text variant="lead" tone="white70">
          {s.purpose}
        </Text>
      </Card>

      <SectionTitle title="กรรมการมองหาอะไร" />
      <Card tone="white" size="card">
        <Bullets items={s.lookFor} />
      </Card>

      <SectionTitle title="ทำอย่างไร" sub="ทำตามลำดับนี้" />
      <Card tone="cream" size="card">
        <Bullets items={s.steps} mark="num" />
      </Card>

      <SectionTitle title="ตัวอย่าง" sub="ตัวอย่างเขียนขึ้นใหม่เพื่อให้เห็นแนวทาง ห้ามคัดลอก ให้ใช้เรื่องจริงของคุณ" />
      {majors.length ? (
        <View testID="portfolio-noprint-major">
          <ChoiceChips
            groupLabel="เลือกวิชาเอก"
            options={['general', ...majors.map((m) => m.id)] as (PortfolioMajorId | 'general')[]}
            value={major}
            onChange={setMajor}
            label={(v) => (v === 'general' ? 'ทั่วไป' : (PORTFOLIO_MAJORS.find((m) => m.id === v)?.title ?? v))}
            testIDPrefix="portfolio-major"
          />
        </View>
      ) : null}
      <Card tone="white" size="card" className="gap-2" testID="portfolio-example">
        <Text variant="h4">{sample.title}</Text>
        <Text variant="body">{sample.text}</Text>
      </Card>

      <SectionTitle title="ไม่ควรทำ" />
      <Card tone="white" size="card">
        <Bullets items={s.avoid} />
      </Card>

      <SectionTitle title="รายการเช็กของฉัน" sub={`ทำแล้ว ${done} จาก ${s.checklist.length}`} />
      <Card tone="cream" size="card" className="gap-4" testID="portfolio-checklist">
        <ProgressLine pct={Math.round((done / s.checklist.length) * 100)} tone="sky" label="ความคืบหน้าของหมวดนี้" />
        {s.checklist.map((t, i) => (
          <Checkbox key={t} testID={`portfolio-check-${i}`} checked={ticked.includes(i)} onChange={() => update((p) => toggleTick(p, s.id, i))} label={t} />
        ))}
      </Card>

      <TextField
        label="โน้ตของฉัน"
        hint="เช่น ผลงานที่จะใช้ ข้อมูลที่ต้องหาเพิ่ม เก็บไว้ในเครื่องนี้เท่านั้น"
        multiline
        maxLength={2000}
        inputClassName="min-h-[140px] py-3"
        value={progress.notes[s.id] ?? ''}
        onChange={(v) => update((p) => ({ ...p, notes: { ...p.notes, [s.id]: v } }))}
        onBlur={() => flushPortfolioDraft(ownerId ?? undefined)}
        testID="portfolio-notes"
      />

      <Text variant="small" tone="muted">
        {PORTFOLIO_NOTE}
      </Text>

      <View testID="portfolio-noprint-actions" className="flex-row flex-wrap items-center gap-3">
        {Platform.OS === 'web' ? <Button variant="outline" label="ส่งออกเป็น PDF" onPress={() => window.print()} testID="portfolio-export" /> : null}
        {next ? <Button href={`/kru/portfolio-section?id=${next.id}`} variant="honey" label={`หมวดต่อไป: ${next.title}`} /> : <Button href="/kru/portfolio" variant="honey" label="กลับไปดูทั้งหมด" />}
        <Sticker name="bee-hold-pencil" size={64} />
      </View>
    </KruPage>
  );
}
