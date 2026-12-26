import {
  type KruMeResponse,
  type KruPartId,
  greeting,
} from "@beeready/shared";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import {
  LineAsk,
  ArrowUpRight,
  Art,
  type ArtName,
  Card,
  type CardTone,
  color,
  EdgeRow,
  hardShadow,
  Highlight,
  Loading,
  ErrorState,
  Text,
  TextLink,
} from "@/components/bee";
import { FocusChips } from "@/components/kru/analysis";
import { CalendarBlock } from "@/components/kru/calendar";
import { KruPage, SectionTitle } from "@/components/kru/page";
import {
  errorMessage,
  kruApi,
  loadErrorMessage,
} from "@/lib/kru-api";
import { ApiError } from "@/lib/api";
import {
  refreshKruMe,
  rememberedOwner,
  useKruCatalog,
  useKruData,
  useKruMe,
} from "@/lib/kru-hooks";
import { startEarly, takeEarly } from "@/lib/early-calls";
import { usePlanIntent } from "@/lib/plan-intent";
import { payForPick } from "@/lib/plan-pick";
import { openFirstFullSet } from "@/lib/start-first-set";
import { useStartIntent } from "@/lib/start-intent";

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
function SoonBadge({ dark, narrow, testID }: { dark: boolean; narrow: boolean; testID?: string }) {
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[{ transform: [{ rotate: "8deg" }] }, hardShadow(narrow ? 3 : 4, color.ink)]}
      className={`absolute border-[1.5px] border-cocoa-900 ${narrow ? "right-4 top-4 rounded-[12px] px-3 py-1" : "right-8 top-8 rounded-[14px] px-4 py-2"} ${dark ? "bg-hive-500" : "bg-white"}`}
    >
      <Text variant={narrow ? "small" : "h4"} weight="bold">
        เร็ว ๆ นี้
      </Text>
    </View>
  );
}

export default function KruHome() {
  const me = useKruMe();
  const catalogState = useKruCatalog();
  // While /me loads, the first calls start for the learner this device showed last (each names its
  // owner, so another account's session is refused and HomeBody asks again for the right one).
  useState(() => {
    const guess = me ? null : rememberedOwner();
    if (guess) {
      startEarly('analysis', guess, () => kruApi.analysis(guess));
      startEarly('calendar', guess, () => kruApi.calendar(guess));
    }
    return null;
  });
  // Signed in after picking a plan on /plans (every sign-in lands here): on to paying for it.
  const buying = usePlanIntent();
  const toCheckout = !!me?.profile && buying !== null;
  useEffect(() => {
    if (toCheckout && buying) void payForPick(buying);
  }, [toCheckout, buying]);
  // Signed in to an account that already existed, after "เริ่มทำชุดเต็มฟรี" on the free set: on to a full set.
  const [starting, endStarting] = useStartIntent();
  const startFor = me?.profile && !toCheckout && starting ? me.user.id : null;
  useEffect(() => {
    // Ends either way: if the set could not be opened, this page shows Home again.
    if (startFor) void openFirstFullSet(startFor).finally(endStarting);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startFor]);
  // The learner's data loads for the learner shown, and only once known: another learner signing in
  // (another tab) remounts the page, so nothing of the one before stays on screen (an open
  // calendar popup closes with it).
  if (!me || toCheckout || startFor)
    return (
      <KruPage testID="kru-home">
        <Loading />
      </KruPage>
    );
  return <HomeBody key={me.user.id} me={me} catalogState={catalogState} />;
}

function HomeBody({ me, catalogState }: { me: KruMeResponse; catalogState: ReturnType<typeof useKruCatalog> }) {
  const width = useWindowDimensions().width;
  // Phones and iPad portrait: the part cards slide sideways, the next one peeking (L, 2026-12-24).
  const slide = width < 1024;
  const owner = me.user.id;
  const { catalog, source: catalogSource, failed: catalogFailed, loaded: catalogLoaded, reload: reloadCatalog } = catalogState;
  const analysis = useKruData(() => takeEarly('analysis', owner, () => kruApi.analysis(owner)), [], {
    toast: false,
  });
  // Home stays mounted under the screens opened from it: coming back (a set finished meanwhile)
  // loads the analysis again, so it never shows the first-set prompt over a finished one.
  const seen = useRef(false);
  const reloadAnalysis = analysis.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) {
        reloadAnalysis();
      }
      seen.current = true;
    }, [reloadAnalysis]),
  );
  const calendar = useKruData(() => takeEarly('calendar', owner, () => kruApi.calendar(owner)), [], {
    toast: false,
  });
  // A failed reload (after a save) keeps the calendar shown, with an open popup and its draft; the
  // error shows beside it. This body is this learner's only (keyed), so nothing crosses accounts.
  const lastCalendar = useRef<typeof calendar.data>(null);
  if (calendar.data) lastCalendar.current = calendar.data;
  // The session is someone else's by now: load that learner, which remounts the page for them.
  const changed = [analysis.error, calendar.error].some(
    (e) => e instanceof ApiError && e.code === "account_changed",
  );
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
  const focusPart = a?.parts.find((p) => p.partId === a.focusPartId);
  const g = me.profile ? greeting(me.profile) : null;

  return (
    <KruPage testID="kru-home">
      {/* One greeting, no bee beside it (L, 2026-12-21: the bee pulled the eye from the logo); the notebook line
          sits under it, not on the same line. */}
      {g ? (
        <View testID="home-greeting" className="gap-1">
          <Text variant="h1">{g.hello}</Text>
          <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
            {g.affirmation ? (
              <View style={{ backgroundColor: color.honey }} className="rounded-[4px] px-1">
                <Text variant="lead" weight="bold">
                  “{g.affirmation}”
                </Text>
              </View>
            ) : null}
            <TextLink href="/kru/profile" label={g.affirmation ? "แก้ไข" : "เขียนสมุดกำลังใจของคุณ"} />
          </View>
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
          {/* A new learner is already greeted above: no second "ยินดีต้อนรับ" headline. */}
          {analysis.data!.empty ? null : (
            <Text variant="h1" testID="focus-headline">
              {focusPart ? `ควรเน้น ${focusPart.title} ก่อน` : "ภาพรวมการเตรียมสอบ"}
            </Text>
          )}
          {a.focus.some((f) => f.pct !== null) ? <FocusChips items={a.focus} /> : null}
        </>
      ) : null}

      {/* New learners: the parts follow the greeting closely (L, 2026-12-21: "too big space"). */}
      <SectionTitle title="ภาคสอบ" sub="ทุกคนสอบครบทุกภาค เลือกภาคที่จะเรียนหรือฝึก" tight={!a || analysis.data!.empty} />
      {/* Phones: the 3 ภาค cards slide sideways (L, 2026-12-20); tablets stack, desktop sits in one row. */}
      {catalogFailed ? (
        <View className="flex-row flex-wrap items-center gap-2" accessibilityRole="alert" testID="catalog-failed">
          <Text variant="small" tone="muted">
            โหลดรายการภาคไม่สำเร็จ จำนวนชุดและสถานะอาจไม่ครบ
          </Text>
          <TextLink size="caption" label="ลองอีกครั้ง" onPress={reloadCatalog} />
        </View>
      ) : null}
      <PartRow slide={slide}>
        {catalog.parts.map((p) => {
          const look = PART_LOOK[p.id];
          const dark = look.tone === "cocoa";
          const partSetCount = catalog.sets.filter(
            (s) => s.partId === p.id,
          ).length;
          // ภาค ข and ค: always shown, with the pill and no tap, until their content is in (L, 2026-12-23).
          const isReady = p.contentReady || partSetCount > 0;
          const card = (
            <Card
              tone={look.tone}
              size="panel"
              shadow
              className={`relative justify-between gap-4 ${slide ? "min-h-[392px] w-[272px]" : "min-h-[515px]"}`}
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
                <Art name={look.art} width={slide ? 210 : 280} />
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
              {/* Not before the list is in: the built-in list has no sets for ข and ค, so it would flash. */}
              {isReady || !catalogLoaded ? null : (
                <SoonBadge dark={dark} narrow={slide} testID={`part-soon-${p.id}`} />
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
      </PartRow>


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

      <LineAsk questions={["เจอเฉลยที่ไม่แน่ใจ", "โอนแล้วยังไม่เปิดสิทธิ์", "เปลี่ยนเครื่องแล้วเข้าไม่ได้"]} />
    </KruPage>
  );
}

function PartRow({ slide, children }: { slide: boolean; children: React.ReactNode }) {
  return slide ? (
    // iPad: the row runs to the screen edges, as on phones (the page's side margin is 32 px there).
    <View className="md:-mx-8">
      <EdgeRow testID="part-row" bleed>{children}</EdgeRow>
    </View>
  ) : (
    <View className="flex-row gap-10">{children}</View>
  );
}
