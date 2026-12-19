import {
  type KruMeResponse,
  type KruPartId,
  gapText,
  greeting,
} from "@beeready/shared";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import {
  ArrowUpRight,
  Art,
  type ArtName,
  Button,
  Card,
  type CardTone,
  color,
  hardShadow,
  Highlight,
  Loading,
  ErrorState,
  Pill,
  ProgressLine,
  Sticker,
  Text,
  TextLink,
} from "@/components/bee";
import { AnalysisBlock, FocusChips } from "@/components/kru/analysis";
import { CalendarBlock } from "@/components/kru/calendar";
import { KruPage, SectionTitle } from "@/components/kru/page";
import {
  errorMessage,
  kruApi,
  loadErrorMessage,
  trialEnded,
} from "@/lib/kru-api";
import { holdStarted } from "@/lib/kru-handoff";
import { ApiError } from "@/lib/api";
import {
  refreshKruMe,
  useKruCatalog,
  useKruData,
  useKruMe,
} from "@/lib/kru-hooks";
import { toastError } from "@/lib/kru-toast";

/** Parts cards: one tone per ภาค (cream, honey, cocoa) with its art and Thai subtitle. */
const PART_LOOK: Record<
  KruPartId,
  { tone: CardTone; art: ArtName; tag: string }
> = {
  a: { tone: "cream", art: "part-a", tag: "ความรู้ทั่วไป" },
  b: { tone: "honey", art: "part-b", tag: "วิชาชีพครู" },
  c: { tone: "cocoa", art: "part-c", tag: "สัมภาษณ์และแฟ้ม" },
};

/** Home: greeting, focus analysis (all parts vs 60%), the Parts cards and the calendar. Same page on every device. */
/** "เร็ว ๆ นี้" sticker in the top-right corner of a part card whose content is not ready (L picked 5B). */
function SoonBadge({ dark, testID }: { dark: boolean; testID?: string }) {
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[{ transform: [{ rotate: "8deg" }] }, hardShadow(4, color.ink)]}
      className={`absolute right-6 top-6 rounded-[14px] border-2 border-cocoa-900 px-4 py-2 md:right-8 md:top-8 ${dark ? "bg-hive-500" : "bg-white"}`}
    >
      <Text variant="h4" weight="bold">
        เร็ว ๆ นี้
      </Text>
    </View>
  );
}

export default function KruHome() {
  const me = useKruMe();
  // The learner's data loads for the learner shown, and only once known: another learner signing in
  // (another tab) remounts the page, so nothing of the one before stays on screen (an open
  // calendar popup closes with it).
  if (!me)
    return (
      <KruPage testID="kru-home">
        <Loading />
      </KruPage>
    );
  return <HomeBody key={me.user.id} me={me} />;
}

function HomeBody({ me }: { me: KruMeResponse }) {
  const owner = me.user.id;
  const { catalog, source: catalogSource, flashcardCount } = useKruCatalog();
  const analysis = useKruData(() => kruApi.analysis(owner), [], {
    toast: false,
  });
  const daily = useKruData(() => kruApi.daily(owner), [], { toast: false });
  const mistakes = useKruData(() => kruApi.mistakes(undefined, owner), [], {
    toast: false,
  });
  const [startingDaily, setStartingDaily] = useState(false);
  // Home stays mounted under the screens opened from it: coming back (a set finished meanwhile)
  // loads the analysis again, so it never shows the first-set prompt over a finished one.
  const seen = useRef(false);
  const reloadAnalysis = analysis.reload;
  const reloadDaily = daily.reload;
  const reloadMistakes = mistakes.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) {
        reloadAnalysis();
        reloadDaily();
        reloadMistakes();
      }
      seen.current = true;
    }, [reloadAnalysis, reloadDaily, reloadMistakes]),
  );
  const calendar = useKruData(() => kruApi.calendar(owner), [], {
    toast: false,
  });
  // A failed reload (after a save) keeps the calendar shown, with an open popup and its draft; the
  // error shows beside it. This body is this learner's only (keyed), so nothing crosses accounts.
  const lastCalendar = useRef<typeof calendar.data>(null);
  if (calendar.data) lastCalendar.current = calendar.data;
  // The session is someone else's by now: load that learner, which remounts the page for them.
  const changed = [
    analysis.error,
    calendar.error,
    daily.error,
    mistakes.error,
  ].some((e) => e instanceof ApiError && e.code === "account_changed");
  // The last one loaded stays while a reload is on its way too (Retry clears the error at once),
  // but never once the session is someone else's: the previous learner's marks are not shown.
  const shownCalendar = changed
    ? null
    : (calendar.data ?? lastCalendar.current);
  useEffect(() => {
    if (changed) refreshKruMe().catch(() => undefined);
  }, [changed]);
  // A session mismatch seen by either read hides both private widgets until the learner is confirmed.
  const a = changed ? undefined : analysis.data?.analysis;
  const d = changed ? null : daily.data;
  const m = changed ? null : mistakes.data;
  const focusPart = a?.parts.find((p) => p.partId === a.focusPartId);
  const g = me.profile ? greeting(me.profile) : null;

  const startDaily = async () => {
    if (startingDaily) return;
    setStartingDaily(true);
    try {
      const sentAt = Date.now();
      const open = await kruApi.startDaily(owner);
      holdStarted(open, owner, sentAt, Date.now());
      router.push(`/kru/attempt?id=${encodeURIComponent(open.attemptId)}`);
    } catch (e) {
      if (trialEnded(e)) router.push("/kru/plans");
      else toastError(e, "เริ่มแผนวันนี้ไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      setStartingDaily(false);
    }
  };

  return (
    <KruPage testID="kru-home">
      {g ? (
        <View className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
          <Sticker name="bee-wave" size={64} />
          <Text variant="lead" weight="medium">
            {g.hello}
          </Text>
          {g.affirmation ? (
            <View
              style={{ backgroundColor: color.honey }}
              className="rounded-[4px] px-1"
            >
              <Text variant="lead" weight="bold">
                “{g.affirmation}”
              </Text>
            </View>
          ) : null}
          <TextLink
            href="/kru/profile"
            label={g.affirmation ? "แก้ไข" : "เขียนสมุดกำลังใจของคุณ"}
          />
        </View>
      ) : null}

      {analysis.loading && !a ? <Loading /> : null}
      {analysis.error && !a ? (
        <ErrorState
          message={errorMessage(analysis.error, "โหลดผลวิเคราะห์ไม่สำเร็จ")}
          onRetry={analysis.reload}
        />
      ) : null}
      {a ? (
        <>
          <Text variant="h1" testID="focus-headline">
            {analysis.data!.empty
              ? `ยินดีต้อนรับ ${me.profile?.nickname ?? ""}`
              : focusPart
                ? `ควรเน้น ${focusPart.title} ก่อน`
                : "ภาพรวมการเตรียมสอบ"}
          </Text>
          <AnalysisBlock
            kicker={`ภาพรวม ${
              a.overall.partIds.length
                ? a.parts
                    .filter((p) => a.overall.partIds.includes(p.partId))
                    .map((p) => p.title)
                    .join(" + ")
                : "ภาค ก. + ข."
            }`}
            total={a.overall}
            passPct={a.passPct}
            note={`${a.windowDays ? `เฉลี่ย ${a.windowDays} วันล่าสุด` : "จากทุกชุดที่ทำ"}${focusPart ? ` · ${focusPart.title} ${gapText(focusPart)}` : ""}`}
            columns={a.parts.map((p) => ({ label: p.title, line: p }))}
            empty={
              analysis.data!.empty ? (
                <View className="gap-4">
                  <Text variant="small" tone="white">
                    ยังไม่มีผลวิเคราะห์ ทำแบบฝึกชุดแรกแล้วจะเห็นว่าควรเน้นภาคไหน
                  </Text>
                  <Button
                    href="/kru/part?id=a"
                    variant="honey"
                    label="เริ่มชุดแรก"
                  />
                </View>
              ) : undefined
            }
          />
          <FocusChips items={a.focus} />
        </>
      ) : null}

      <SectionTitle title="ภาคสอบ" sub="ทุกคนสอบครบทุกภาค เลือกภาคที่จะเรียนหรือฝึก" />
      <View className="flex-col gap-6 lg:flex-row lg:gap-10">
        {catalog.parts.map((p) => {
          const look = PART_LOOK[p.id];
          const dark = look.tone === "cocoa";
          const partSetCount = catalog.sets.filter(
            (s) => s.partId === p.id,
          ).length;
          const isReady =
            p.contentReady || partSetCount > 0 || p.format === "portfolio";
          const card = (
            <Card
              tone={look.tone}
              size="panel"
              shadow
              className="relative min-h-[440px] justify-between gap-4 lg:min-h-[515px]"
              outline
            >
              <View className="gap-1">
                <Highlight
                  size="h3"
                  tone={look.tone === "cream" ? "honey" : "white"}
                >
                  {p.title}
                </Highlight>
                <Highlight
                  size="h3"
                  tone={look.tone === "cream" ? "honey" : "white"}
                >
                  {look.tag}
                </Highlight>
                {partSetCount > 0 && catalogSource === "r2" ? (
                  <Text
                    variant="caption"
                    tone={dark ? "white70" : "muted"}
                    className="mt-1"
                  >
                    {`${partSetCount} ชุดฝึกพร้อมทำ`}
                  </Text>
                ) : null}
              </View>
              <View className="items-center">
                <Art name={look.art} width={280} />
              </View>
              <View className="flex-row items-center gap-3">
                <View
                  className={`h-[41px] w-[41px] items-center justify-center rounded-full ${dark ? "bg-white" : "bg-cocoa-900"}`}
                >
                  <ArrowUpRight size={20} color={color.sky} />
                </View>
                <Text variant="lead" tone={dark ? "white" : "ink"}>
                  เข้าไปดู
                </Text>
              </View>
              {isReady ? null : (
                <SoonBadge dark={dark} testID={`part-soon-${p.id}`} />
              )}
            </Card>
          );
          // Not ready yet (เร็ว ๆ นี้): the card shows but can't be tapped.
          if (!isReady)
            return (
              <View
                key={p.id}
                testID={`part-card-${p.id}`}
                className="lg:flex-1"
              >
                {card}
              </View>
            );
          return (
            <Link key={p.id} href={`/kru/part?id=${p.id}`} asChild>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={p.title}
                testID={`part-card-${p.id}`}
                className="lg:flex-1"
              >
                {card}
              </Pressable>
            </Link>
          );
        })}
      </View>

      {/* Daily plan, mistakes and flashcards come after the parts (L, 2026-12-19), as their own block. */}
      <View className="h-6 md:h-12" />
      {d || m ? (
        <View className="flex-col gap-4 md:flex-row md:gap-6">
          {d ? (
            <Card
              testID="daily-plan-card"
              tone="cream"
              size="card"
              className="flex-1 justify-between gap-4"
            >
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Highlight size="small">แผนวันนี้</Highlight>
                <Pill testID="daily-streak-pill">
                  <Text variant="caption" weight="bold">
                    {`ต่อเนื่อง ${d.streak} วัน`}
                  </Text>
                </Pill>
              </View>
              <View className="gap-2">
                <View className="flex-row items-baseline justify-between gap-2">
                  <Text variant="h3" testID="daily-progress-text">
                    {`${d.doneToday} / ${d.target} ข้อ`}
                  </Text>
                  <Text variant="small" tone="muted">
                    {d.completed
                      ? "ครบเป้าวันนี้แล้ว"
                      : d.openAttemptId
                        ? "กำลังทำค้างไว้"
                        : "ทำวันละนิดให้ต่อเนื่อง"}
                  </Text>
                </View>
                <ProgressLine
                  pct={
                    d.target > 0
                      ? Math.round((d.doneToday / d.target) * 100)
                      : 0
                  }
                  tone={d.completed ? "sky" : "cocoa"}
                  label="ความคืบหน้าแผนวันนี้"
                />
              </View>
              <View className="flex-row flex-wrap items-center gap-3">
                <Button
                  testID="daily-start-btn"
                  variant={d.completed ? "outline" : "honey"}
                  label={
                    d.openAttemptId
                      ? "ทำต่อจากเดิม"
                      : d.completed
                        ? "ฝึกเพิ่มอีกชุด"
                        : "เริ่มแผนวันนี้"
                  }
                  busy={startingDaily}
                  onPress={() => void startDaily()}
                />
                {d.longestStreak > 0 ? (
                  <Text variant="caption" tone="muted">
                    {`สถิติสูงสุด ${d.longestStreak} วัน`}
                  </Text>
                ) : null}
              </View>
            </Card>
          ) : null}
          {m ? (
            <Card
              testID="mistakes-summary-card"
              tone="white"
              size="card"
              className="justify-between gap-4 md:max-w-[380px] md:flex-[0.8]"
            >
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Highlight size="small" tone="sky">
                  สมุดข้อผิด
                </Highlight>
                <Pill>
                  <Text
                    variant="caption"
                    weight="bold"
                    testID="mistakes-total-badge"
                  >
                    {`${m.total} ข้อ`}
                  </Text>
                </Pill>
              </View>
              <Text variant="small" tone="muted">
                {m.total > 0
                  ? "รวบรวมข้อที่เคยตอบผิดและเว้นว่างไว้ให้กลับมาฝึกซ้ำ ตอบถูก 1 ครั้งระบบจะนำออกจากสมุด"
                  : "ยังไม่มีข้อที่ตอบผิด ทำชุดฝึกแล้วข้อที่พลาดจะถูกเก็บไว้ที่นี่อัตโนมัติ"}
              </Text>
              <Button
                href="/kru/mistakes"
                variant={m.total > 0 ? "dark" : "outline"}
                label={m.total > 0 ? "ทบทวนข้อที่ผิด" : "เปิดสมุดข้อผิด"}
                testID="home-mistakes-link"
              />
            </Card>
          ) : null}
        </View>
      ) : null}

      <Card
        testID="flashcards-summary-card"
        tone="white"
        size="box"
        className="flex-row flex-wrap items-center justify-between gap-4"
      >
        <View className="min-w-[200px] flex-1 gap-1.5">
          <View className="flex-row flex-wrap items-center gap-2">
            <Highlight size="small">แฟลชการ์ด</Highlight>
            {typeof flashcardCount === "number" && flashcardCount > 0 ? (
              <Pill tone="cream" testID="flashcards-total-badge">
                <Text
                  variant="caption"
                  weight="bold"
                >{`${flashcardCount} ใบ`}</Text>
              </Pill>
            ) : null}
          </View>
          <Text variant="small" tone="muted">
            ทบทวนหลักการสำคัญ กฎหมายการศึกษา และข้อควรจำแบบพลิกการ์ด
          </Text>
        </View>
        <Button
          href="/kru/flashcards"
          variant="outline"
          label="เปิดแฟลชการ์ด"
          testID="home-flashcards-link"
        />
      </Card>

      {shownCalendar ? (
        // One block: the error appearing above it must not remount the calendar (an open editor stays).
        <View className="gap-6 md:gap-8">
          {calendar.error ? (
            <ErrorState
              message={loadErrorMessage(calendar.error, "โหลดปฏิทินล่าสุดไม่สำเร็จ")}
              onRetry={calendar.reload}
            />
          ) : null}
          <CalendarBlock data={shownCalendar} onChanged={calendar.reload} />
        </View>
      ) : calendar.loading ? (
        <Loading />
      ) : calendar.error ? (
        <ErrorState
          message={loadErrorMessage(calendar.error, "โหลดปฏิทินไม่สำเร็จ")}
          onRetry={calendar.reload}
        />
      ) : null}
    </KruPage>
  );
}
