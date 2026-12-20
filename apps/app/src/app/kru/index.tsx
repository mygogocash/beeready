import { type KruMeResponse, greeting } from "@beeready/shared";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { View } from "react-native";

import {
  color,
  Loading,
  ErrorState,
  Sticker,
  Text,
  TextLink,
} from "@/components/bee";
import { FocusChips } from "@/components/kru/analysis";
import { CalendarBlock } from "@/components/kru/calendar";
import { GuestHome } from "@/components/kru/guest";
import { KruPage, SectionTitle } from "@/components/kru/page";
import { PartCards } from "@/components/kru/part-cards";
import {
  errorMessage,
  kruApi,
  loadErrorMessage,
} from "@/lib/kru-api";
import { ApiError } from "@/lib/api";
import {
  refreshKruMe,
  useKruData,
  useKruMe,
  useKruSignedOut,
} from "@/lib/kru-hooks";
import { hasSeenWelcome, takeReturnTo } from "@/lib/onboarding";

/** Home: greeting, focus analysis (all parts vs 60%), the Parts cards and the calendar. Same page on every device. */
export default function KruHome() {
  // Signed out: guest mode (the same home with guest versions of the personal blocks) instead of
  // the log-in page; the app intro comes first, once per device.
  const signedOut = useKruSignedOut();
  const me = useKruMe({ redirect: false });
  useEffect(() => {
    if (signedOut && !hasSeenWelcome()) router.replace("/kru/welcome");
  }, [signedOut]);
  if (signedOut && !me) return <GuestHome />;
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
  // Back from sign-up or log-in that started on a locked item in guest mode: open that item again.
  useEffect(() => {
    const to = takeReturnTo();
    if (to) router.push(to as never);
  }, []);
  const analysis = useKruData(() => kruApi.analysis(owner), [], {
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
  const calendar = useKruData(() => kruApi.calendar(owner), [], {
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
          <FocusChips items={a.focus} />
        </>
      ) : null}

      <SectionTitle title="ภาคสอบ" sub="ทุกคนสอบครบทุกภาค เลือกภาคที่จะเรียนหรือฝึก" />
      <PartCards />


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
