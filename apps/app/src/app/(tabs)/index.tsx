import { SITE_CONFIG, pathStates } from '@beeready/shared';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { Bar } from '@/components/home/bar';
import { LearningPath } from '@/components/home/learning-path';
import { HomeMockCard } from '@/components/home/mock-card';
import { HomeSkeleton } from '@/components/home/skeleton';
import { DailyGoalCard, StatsRow } from '@/components/home/stats';
import { SubjectTabs } from '@/components/home/subject-tabs';
import { UnitDetail } from '@/components/home/unit-detail';
import { Icon } from '@/components/icons';
import { LandingScreen } from '@/components/landing/landing-screen';
import { IconButton, Screen, Sheet, T } from '@/components/ui';
import { findMock, getExam, subjectsOf } from '@/lib/content';
import { useLayout } from '@/lib/layout';
import { startSync, useStore } from '@/lib/store';

/** Home (tab เรียน) or the public BeeReady landing page at `/` on web. */
export default function Home() {
  const { app } = useLocalSearchParams<{ app?: string }>();
  const [showLegacyGp, setShowLegacyGp] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const isGpParam = app === 'gp' || new URLSearchParams(window.location.search).get('app') === 'gp';
    if (isGpParam) {
      setShowLegacyGp(true);
      return;
    }
    if (window.location.hostname === SITE_CONFIG.prodHost) {
      setShowLegacyGp(false);
      return;
    }
    try {
      setShowLegacyGp(Boolean(window.localStorage.getItem('bee.profile.v1')));
    } catch {
      setShowLegacyGp(false);
    }
  }, [app]);

  // Native apps launch directly into BeeReady ครูผู้ช่วย (/kru).
  if (Platform.OS !== 'web') return <Redirect href="/kru" />;
  if (!showLegacyGp) return <LandingScreen />;
  return <LegacyHome />;
}

function LegacyHome() {
  const hydrated = useStore((s) => s.hydrated);
  // The root layout skips this on /kru pages: a visitor who comes here from one starts it now.
  useEffect(() => {
    startSync();
  }, []);
  return (
    <Screen inTabs width="wide" testID="home">
      {hydrated ? <HomeContent /> : <HomeSkeleton />}
    </Screen>
  );
}

function HomeContent() {
  const router = useRouter();
  const { isTablet } = useLayout();
  const profile = useStore((s) => s.profile);
  const summary = useStore((s) => s.summary);
  const exam = getExam(profile?.examId);
  const mock = exam.mocks?.[0] ? (findMock(exam, 'mock-1') ?? exam.mocks[0]) : undefined;

  const paths = subjectsOf(exam).map((subject) => ({
    subject,
    nodes: pathStates(subject.units, summary.units, profile?.unlocked?.[subject.id] ?? 0),
  }));
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetUnit, setSheetUnit] = useState<string | null>(null);

  // Default: the first subject that still has a current unit.
  const fallbackId = paths.find((p) => p.nodes.some((n) => n.state === 'current'))?.subject.id ?? paths[0]?.subject.id;
  const active = paths.find((p) => p.subject.id === (subjectId ?? fallbackId)) ?? paths[0];
  if (!active) return null;
  const { subject, nodes } = active;

  const currentNode = nodes.find((n) => n.state === 'current');
  const selectedId =
    selected && nodes.some((n) => n.unitId === selected) ? selected : (currentNode?.unitId ?? nodes[nodes.length - 1]?.unitId ?? null);
  const finished = nodes.filter((n) => n.state === 'done' || n.state === 'skipped').length;
  const subjectReadiness = summary.readiness?.subjects.find((s) => s.subjectId === subject.id);

  const detailFor = (unitId: string | null) => {
    const index = unitId ? subject.units.findIndex((u) => u.id === unitId) : -1;
    if (index < 0) return null;
    return { unit: subject.units[index]!, node: nodes[index]!, index };
  };
  const panel = detailFor(selectedId);
  const sheet = detailFor(sheetUnit);

  const start = (unitId: string) => {
    setSheetUnit(null);
    router.push(`/lesson?unit=${unitId}`);
  };
  const selectUnit = (unitId: string) => {
    setSelected(unitId);
    if (!isTablet) setSheetUnit(unitId);
  };

  return (
    <View className="gap-4 pt-4">
      <View className="gap-3 md:flex-row md:items-start md:gap-6">
        <View className="md:flex-1">
          <StatsRow profile={profile} summary={summary} />
        </View>
        <DailyGoalCard done={summary.today.questions} goal={profile?.dailyGoal ?? 20} className="md:w-[340px] lg:w-[400px]" />
      </View>

      <View className="gap-4 md:flex-row md:items-start md:gap-6">
        <View className="gap-3 md:flex-1">
          <SubjectTabs
            subjects={paths.map((p) => p.subject)}
            value={subject.id}
            onChange={(id) => {
              setSubjectId(id);
              setSelected(null);
            }}
          />
          <View className="gap-1.5 px-1">
            <View className="flex-row items-baseline justify-between gap-2">
              <T className="shrink font-bold text-navy-900" numberOfLines={1}>
                {subject.title}
              </T>
              <T className="text-sm text-ink-500">
                {finished}/{nodes.length} บท
              </T>
            </View>
            <Bar value={nodes.length ? finished / nodes.length : 0} />
            <T className="text-xs text-ink-500">
              ความพร้อมวิชานี้ {subjectReadiness?.pct ?? 0}% · เกณฑ์ผ่าน {subject.passPct}%
            </T>
          </View>
          <LearningPath subject={subject} nodes={nodes} selectedId={isTablet ? selectedId : null} onSelect={selectUnit} />
        </View>

        <View className="gap-4 md:w-[340px] lg:w-[400px]">
          {panel && isTablet ? (
            <View className="hidden rounded-3xl border border-ink-100 bg-white p-5 md:flex">
              <UnitDetail exam={exam} subject={subject} {...panel} onStart={start} />
            </View>
          ) : null}
          {mock ? <HomeMockCard mock={mock} /> : null}
        </View>
      </View>

      <Sheet visible={!!sheet && !isTablet} onClose={() => setSheetUnit(null)} label="รายละเอียดบทเรียน" testID="unit-sheet">
        {sheet ? (
          <View>
            <View className="-mr-2 -mt-2 flex-row justify-end">
              <IconButton accessibilityLabel="ปิด" onPress={() => setSheetUnit(null)}>
                <Icon name="close" size={22} color="#3C4460" />
              </IconButton>
            </View>
            <UnitDetail exam={exam} subject={subject} {...sheet} onStart={start} />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}
