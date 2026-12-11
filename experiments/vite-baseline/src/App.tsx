import type { QuestionPack } from '@beeready/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link, Route, Switch } from 'wouter';

import { authClient } from '../../../apps/app/src/lib/auth-client';
import { signInWithRedirect } from '../../../apps/app/src/lib/sign-in';
import { useLiffStatus } from '../../../apps/app/src/lib/use-liff';
import { useLineSession } from '../../../apps/app/src/lib/use-line-session';

export function App() {
  useEffect(() => {
    performance.mark('bee:hydrated');
  }, []);
  return (
    <Switch>
      <Route path="/practice" component={Practice} />
      <Route component={Home} />
    </Switch>
  );
}

const btn = 'flex min-h-12 w-full items-center justify-center rounded-xl px-5 py-3 text-base font-bold';

function Home() {
  const session = useLineSession();
  const liff = useLiffStatus();
  const [redirecting, setRedirecting] = useState(false);
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-5">
      <div className="pt-4">
        <h1 className="text-3xl font-bold">BeeReady 🐝</h1>
        <p className="text-ink-700">เตรียมสอบ ก.พ. ภาค ก ทุกวัน วันละนิด</p>
      </div>
      <section className="flex flex-col gap-4 rounded-2xl bg-white p-5 shadow-sm">
        {session.kind === 'loading' && <p className="text-ink-700">กำลังตรวจสอบการเข้าสู่ระบบ… ({session.detail})</p>}
        {session.kind === 'signed-in' && (
          <div className="flex items-center gap-3">
            {session.image ? <img src={session.image} alt="" className="h-12 w-12 rounded-full" /> : null}
            <div>
              <p className="text-sm text-ink-500">เข้าสู่ระบบด้วย LINE แล้ว</p>
              <p className="text-lg font-bold">สวัสดี, {session.name}</p>
            </div>
          </div>
        )}
        {session.kind === 'signed-out' && (
          <>
            <p className="text-ink-700">เข้าสู่ระบบเพื่อบันทึกผลการฝึกของคุณ</p>
            <button
              className={`${btn} bg-line text-white`}
              disabled={redirecting}
              onClick={() => {
                setRedirecting(true);
                signInWithRedirect('/').catch(() => setRedirecting(false));
              }}
            >
              เข้าสู่ระบบด้วย LINE
            </button>
          </>
        )}
        {session.kind === 'error' && <p className="text-red-700">เข้าสู่ระบบไม่สำเร็จ: {session.message}</p>}
      </section>
      <Link href="/practice" className={`${btn} bg-honey-400`}>
        เริ่มทำข้อสอบ (5 ข้อ จับเวลา 5 นาที)
      </Link>
      {session.kind === 'signed-in' && (
        <button className={`${btn} border border-ink-500/30`} onClick={() => authClient.signOut()}>
          ออกจากระบบ
        </button>
      )}
      <p className="mt-6 rounded-xl border border-ink-500/20 p-3 text-xs text-ink-500">LIFF: {liff.state}</p>
    </main>
  );
}

const LETTERS = ['ก', 'ข', 'ค', 'ง'];
const clock = (s: number) =>
  `${String(Math.floor(Math.max(0, s) / 60)).padStart(2, '0')}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

function Practice() {
  const [pack, setPack] = useState<QuestionPack | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [current, setCurrent] = useState(0);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    fetch('/packs/sample-5.json')
      .then((r) => r.json() as Promise<QuestionPack>)
      .then((p) => {
        setPack(p);
        setAnswers(p.questions.map(() => null));
        setDeadline(Date.now() + p.timeLimitSec * 1000);
      });
  }, []);
  useEffect(() => {
    if (!deadline || submitted) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [deadline, submitted]);
  const remaining = deadline ? Math.ceil((deadline - now) / 1000) : 0;
  useEffect(() => {
    if (deadline && remaining <= 0) setSubmitted(true);
  }, [deadline, remaining]);
  const score = useMemo(
    () => (pack ? pack.questions.reduce((n, q, i) => n + (answers[i] === q.answerIndex ? 1 : 0), 0) : 0),
    [pack, answers],
  );
  if (!pack) return <p className="p-6 text-center">กำลังโหลดชุดข้อสอบ…</p>;
  const q = pack.questions[current]!;
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center gap-3 border-b border-ink-500/10 bg-white px-4 py-3">
        <Link href="/" className="text-honey-700">
          ‹ กลับ
        </Link>
        <span className="flex-1 truncate text-sm text-ink-700">{pack.title}</span>
        <span className="rounded-lg bg-honey-100 px-3 py-1 text-lg font-bold">{submitted ? 'ส่งแล้ว' : clock(remaining)}</span>
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <nav className="flex gap-2 overflow-x-auto border-b border-ink-500/10 bg-white px-4 py-3 md:w-80 md:flex-col md:border-b-0 md:border-r">
          {pack.questions.map((item, i) => (
            <button
              key={item.id}
              onClick={() => setCurrent(i)}
              className={`flex items-center gap-3 rounded-xl text-left md:p-3 ${i === current ? 'md:bg-honey-100' : ''}`}
            >
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-bold ${
                  answers[i] !== null ? 'bg-honey-400' : 'border border-ink-500/20 bg-honey-50'
                } ${i === current ? 'border-2 border-ink-900' : ''}`}
              >
                {i + 1}
              </span>
              <span className="hidden md:block">
                <span className="block text-xs text-ink-500">{item.topic}</span>
                <span className="line-clamp-2 text-sm">{item.prompt}</span>
              </span>
            </button>
          ))}
        </nav>
        <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-5">
          <p className="text-sm text-ink-500">
            ข้อ {current + 1} จาก {pack.questions.length} · {q.topic}
          </p>
          <h2 className="text-xl leading-relaxed font-bold">{q.prompt}</h2>
          {q.choices.map((c, ci) => (
            <button
              key={ci}
              role="radio"
              aria-checked={answers[current] === ci}
              onClick={() => !submitted && setAnswers((a) => a.map((v, i) => (i === current ? ci : v)))}
              className={`flex gap-3 rounded-xl border-2 p-4 text-left ${
                submitted && ci === q.answerIndex
                  ? 'border-green-600 bg-green-50'
                  : answers[current] === ci
                    ? 'border-honey-500 bg-honey-100'
                    : 'border-ink-500/20 bg-white'
              }`}
            >
              <b className="text-honey-700">{LETTERS[ci]}.</b>
              <span>{c}</span>
            </button>
          ))}
          {submitted && <p className="rounded-xl bg-white p-4 text-sm text-ink-700">เฉลย: {q.explanation}</p>}
          <div className="flex gap-3">
            <button className={`${btn} border border-ink-500/30`} disabled={current === 0} onClick={() => setCurrent((c) => c - 1)}>
              ก่อนหน้า
            </button>
            {current < pack.questions.length - 1 ? (
              <button className={`${btn} bg-honey-400`} onClick={() => setCurrent((c) => c + 1)}>
                ถัดไป
              </button>
            ) : (
              <button className={`${btn} bg-honey-400`} disabled={submitted} onClick={() => setSubmitted(true)}>
                ส่งคำตอบ
              </button>
            )}
          </div>
          {submitted && (
            <p className="rounded-2xl bg-white p-5 text-center text-4xl font-bold">
              {score} / {pack.questions.length}
            </p>
          )}
        </main>
      </div>
    </div>
  );
}
