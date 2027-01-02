import { PASS_DAYS, SITE_CONFIG, type PublicConfigResponse } from '@beeready/shared';
import { useEffect, useMemo, useState } from 'react';

import { useCopyrightLine } from '@/lib/copyright';
import { useKruFonts } from '@/lib/fonts';

import {
  CURRICULUM_SUBJECTS,
  DEFAULT_PUBLIC_CONFIG,
  FEATURE_ITEMS,
  IPAD_BENEFITS,
  LINE_OA_URL,
  MAJOR_COUNT,
  PART_A_LESSON_COUNT,
  SUBJECT_LESSON_COUNT,
  PART_A_SUBJECT_COUNT,
  PART_SUMMARY_CARDS,
  SAMPLE_CORRECT_CHOICE,
  SAMPLE_QUESTION,
  SITE_URL,
  buildFaqItems,
  buildLandingJsonLd,
  buildScheduleItems,
  countdownTargetIso,
} from './data';
import { LANDING_CSS } from './landing-styles';
import {
  H1,
  H2,
  H3,
  JsonLdScript,
  LandingStyleSheet,
  P,
  SemanticArticle,
  SemanticFooter,
  SemanticHeader,
  SemanticImg,
  SemanticLink,
  SemanticMain,
  SemanticNav,
  SemanticSection,
} from './semantics.web';

function pad2(n: number) {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function getCountdownParts(targetIso: string, nowMs: number) {
  const target = Date.parse(targetIso);
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  return {
    d: pad2(diffSec / 86_400),
    h: pad2((diffSec % 86_400) / 3600),
    m: pad2((diffSec % 3600) / 60),
    s: pad2(diffSec % 60),
  };
}

/** Leaf component so the 1-second timer never re-renders the whole landing page or JsonLdScript. */
function LandingCountdown({ officialDates }: { officialDates: PublicConfigResponse['officialDates'] }) {
  const [countdown, setCountdown] = useState<{ d: string; h: string; m: string; s: string } | null>(null);
  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      setCountdown(getCountdownParts(countdownTargetIso(officialDates, now), now));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [officialDates]);
  const cd = countdown ?? { d: '--', h: '--', m: '--', s: '--' };
  return (
    <div className="br-flips" aria-label="นับถอยหลังวันเปิดรับสมัครสอบ">
      <div className="br-fl">
        <b>{cd.d}</b>
        <span>วัน</span>
      </div>
      <div className="br-fl">
        <b>{cd.h}</b>
        <span>ชั่วโมง</span>
      </div>
      <div className="br-fl">
        <b>{cd.m}</b>
        <span>นาที</span>
      </div>
      <div className="br-fl">
        <b>{cd.s}</b>
        <span>วินาที</span>
      </div>
    </div>
  );
}

/**
 * React 19 natively hoists `<link>` and `<meta>` tags rendered in the tree straight into `<head>`
 * during static SSR, ensuring canonical/hreflang/keywords appear in the exported HTML without
 * leaking them onto inner routes like `/login`.
 */
function LandingHead() {
  return (
    <>
      <link rel="alternate" hrefLang="th" href={`${SITE_URL}/`} />
      <link rel="alternate" hrefLang="x-default" href={`${SITE_URL}/`} />
      <meta
        name="keywords"
        content="เตรียมสอบครูผู้ช่วย, สอบครูผู้ช่วย, ข้อสอบครูผู้ช่วย, แนวข้อสอบครูผู้ช่วย, ข้อสอบครูผู้ช่วยฟรี, สอบครูผู้ช่วย ภาค ก, ภาค ข, ภาค ค, ติวสอบครูผู้ช่วย, แอปเตรียมสอบครู, BeeReady"
      />
    </>
  );
}

/**
 * Production Expo Router landing page for BeeReady (`/` and `/landing`).
 * Renders 100% of visible content during static SSR (no client-only gate) for instant FCP/LCP,
 * full search-engine indexing, AEO/GEO citation readiness, and WCAG AA/AAA accessibility.
 */
export function LandingScreen() {
  const copyright = useCopyrightLine();
  useKruFonts();
  const [pickedChoice, setPickedChoice] = useState<number | null>(null);
  const [openFeature, setOpenFeature] = useState<number>(0);
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [pubCfg, setPubCfg] = useState<PublicConfigResponse>(DEFAULT_PUBLIC_CONFIG);
  // Plan buttons open LINE while the server says payment is off, and go to sign-up once it is on.
  const [payOpen, setPayOpen] = useState(false);
  useEffect(() => {
    fetch('/api/billing/status', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { enabled?: boolean } | null) => setPayOpen(j?.enabled === true))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    fetch('/api/public-config', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: Partial<PublicConfigResponse> | null) => {
        if (!alive || !json) return;
        setPubCfg({
          officialDates: Array.isArray(json.officialDates) ? json.officialDates.filter((d) => d.confirmed) : DEFAULT_PUBLIC_CONFIG.officialDates,
          pricing: json.pricing ?? DEFAULT_PUBLIC_CONFIG.pricing,
          trialDays: typeof json.trialDays === 'number' ? json.trialDays : DEFAULT_PUBLIC_CONFIG.trialDays,
          maxDevices: typeof json.maxDevices === 'number' ? json.maxDevices : DEFAULT_PUBLIC_CONFIG.maxDevices,
          passPct: typeof json.passPct === 'number' ? json.passPct : DEFAULT_PUBLIC_CONFIG.passPct,
          freeRoundSize: typeof json.freeRoundSize === 'number' ? json.freeRoundSize : DEFAULT_PUBLIC_CONFIG.freeRoundSize,
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const scheduleItems = useMemo(() => buildScheduleItems(pubCfg.officialDates), [pubCfg.officialDates]);
  const allDatesConfirmed = pubCfg.officialDates.length > 0 && pubCfg.officialDates.every((d) => d.confirmed);
  const faqItems = useMemo(() => buildFaqItems(pubCfg), [pubCfg]);
  const jsonLd = useMemo(() => buildLandingJsonLd(pubCfg), [pubCfg]);
  const pickedCorrect = pickedChoice !== null ? SAMPLE_QUESTION.choices[pickedChoice]?.correct === true : false;

  return (
    <div className="br-land" data-testid="landing-screen">
      <LandingHead />
      <LandingStyleSheet css={LANDING_CSS} />
      <JsonLdScript data={jsonLd} />

      <div className="br-hband">
        <SemanticHeader>
          <div className="br-inner">
            <SemanticNav className="br-nav" ariaLabel="เมนูหลัก">
              <SemanticLink href="/" className="br-brand" ariaLabel="BeeReady หน้าแรก">
                <SemanticImg src="/landing-img/BeeReady-Color.svg" alt="BeeReady" width={191} height={52} priority />
              </SemanticLink>
              <div className="br-nr">
                <SemanticLink href="/login" className="br-login-link">
                  เข้าสู่ระบบ
                </SemanticLink>
                <SemanticLink href="/login" className="br-btn br-btn-honey br-btn-sm">
                  สมัครฟรี {pubCfg.trialDays} วัน
                </SemanticLink>
              </div>
            </SemanticNav>
          </div>
        </SemanticHeader>

        <SemanticSection className="s-hero" ariaLabel={`แนะนำ ${SITE_CONFIG.name}`}>
          <div className="br-inner">
            <div className="br-hero-grid">
              <div className="br-hero-copy">
                <H1>
                  เตรียมสอบครูผู้ช่วย
                  <br />
                  แบบง่าย ๆ ทีละก้าว
                </H1>
                <P className="br-lead">
                  เรียนสั้น ๆ ทำข้อสอบ แล้วอ่านเฉลยพร้อมเหตุผล ครบทั้งภาค ก ข และ ค ในที่เดียว เริ่มภาค ก ฟรี {pubCfg.trialDays} วัน ไม่ต้องใช้บัตรเครดิต
                </P>
                <div className="br-ctas">
                  <SemanticLink href="/free" className="br-btn br-btn-dark">
                    ลองทำข้อสอบฟรี 10 ข้อ
                  </SemanticLink>
                  <SemanticLink href="/login" className="br-btn br-btn-outline">
                    ลงทะเบียน
                  </SemanticLink>
                </div>
              </div>
              <div className="br-hero-art">
                <div className="br-hero-blob" aria-hidden="true" />
                <SemanticImg src="/landing-img/bee.svg" alt="มาสคอตผึ้ง BeeReady" width={360} height={300} className="br-hero-bee" priority />
              </div>
            </div>
          </div>
        </SemanticSection>
      </div>

      <SemanticMain>
        {/* Sample Question */}
        <SemanticSection className="br-sec" ariaLabel="ข้อสอบตัวอย่าง">
          <div className="br-inner">
            <div className="br-card-shadow br-tq">
              <div className="br-tq-head">
                <span className="br-tag">{SAMPLE_QUESTION.tag}</span>
                <H2>
                  ลองทำสักข้อ
                  <br />
                  ดูว่าพร้อมแค่ไหน
                </H2>
              </div>
              <div>
                <P className="br-tq-prompt">{SAMPLE_QUESTION.prompt}</P>
                <div className="br-tq-opts" role="group" aria-label="ตัวเลือกคำตอบ">
                  {SAMPLE_QUESTION.choices.map((c, idx) => {
                    const cls =
                      pickedChoice === null
                        ? 'br-opt'
                        : c.correct
                          ? 'br-opt br-opt-ok'
                          : idx === pickedChoice
                            ? 'br-opt br-opt-no'
                            : 'br-opt';
                    return (
                      <button
                        key={c.key}
                        type="button"
                        disabled={pickedChoice !== null}
                        className={cls}
                        onClick={() => setPickedChoice(idx)}
                      >
                        <span className="br-opt-key">{c.key}</span>
                        <span>{c.label}</span>
                      </button>
                    );
                  })}
                </div>
                {pickedChoice !== null ? (
                  <div className="br-tq-res" role="status">
                    <div>
                      <strong>{pickedCorrect ? 'ถูกต้อง! เก่งมาก' : `ใกล้แล้ว คำตอบที่ถูกคือ ${SAMPLE_CORRECT_CHOICE.key}. ${SAMPLE_CORRECT_CHOICE.label}`}</strong>
                      <span>{SAMPLE_QUESTION.correctExplanation}</span>
                    </div>
                    <SemanticLink href="/login" className="br-btn br-btn-dark br-btn-sm">
                      ดูเฉลยทีละขั้น
                    </SemanticLink>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Countdown */}
            <div className="br-card-shadow br-cdx">
              <div className="br-cdh">
                <SemanticImg src="/landing-img/s/bee-cheer-confetti.svg" alt="" width={120} height={120} />
                <div>
                  <span className="br-soon">ใกล้แล้ว!</span>
                  <H2>พร้อมลุยกันหรือยัง? เริ่มเตรียมตัวตั้งแต่วันนี้</H2>
                </div>
              </div>
              <LandingCountdown officialDates={pubCfg.officialDates} />
            </div>
          </div>
        </SemanticSection>

        {/* Schedule */}
        {scheduleItems.length > 0 ? (
          <SemanticSection className="br-sec" ariaLabel="กำหนดการสมัครและสอบ">
            <div className="br-inner">
              <div className="br-sec-head">
                <H2 className="br-label">กำหนดการสมัครและสอบ</H2>
                <P className="br-muted">{allDatesConfirmed ? 'กำหนดการตามประกาศทางการล่าสุด' : 'วันที่ตัวอย่างจากปฏิทินในแอป (ร่าง รอเช็กกับประกาศทางการ)'}</P>
              </div>
              <div className="br-ag-list">
                {scheduleItems.map((item) => (
                  <div key={item.title} className="br-ag-row">
                    <div className="br-ag-date">
                      <strong>{item.date}</strong>
                      {item.time ? <span>{item.time}</span> : null}
                    </div>
                    <SemanticArticle className="br-ag-card">
                      <div className="br-ag-icon" style={{ background: item.iconBg }}>
                        <SemanticImg src={item.icon} alt="" width={50} height={50} />
                      </div>
                      <div>
                        <H3>{item.title}</H3>
                        <P>{item.desc}</P>
                        <SemanticLink href={item.href} className="br-ag-link">
                          {item.cta} ↗
                        </SemanticLink>
                      </div>
                    </SemanticArticle>
                  </div>
                ))}
              </div>
            </div>
          </SemanticSection>
        ) : null}

        {/* iPad Note Band */}
        <SemanticSection className="br-wr-band" ariaLabel="เขียนทดบน iPad ได้เหมือนกระดาษจริง">
          <div className="br-inner">
            <div className="br-wr-grid">
              <div className="br-wr-copy">
                <H2>
                  ปัญหาของคนเตรียมสอบ
                  <br />
                  เราจัดการให้แล้ว
                </H2>
                <P>เขียนบน iPad ได้เหมือนกระดาษจริง ไม่ต้องหอบหนังสือ ไม่ต้องสลับไปหยิบกระดาษทด</P>
                <ul className="br-checks">
                  {IPAD_BENEFITS.map((b) => (
                    <li key={b}>
                      <span className="br-check-dot" aria-hidden="true">
                        ✓
                      </span>
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
                <SemanticLink href="/login" className="br-btn br-btn-dark">
                  ลงทะเบียนเลย
                </SemanticLink>
              </div>
              <div className="br-ipad-mock" aria-hidden="true">
                <div className="br-ipad-frame">
                  <div className="br-ipad-screen">
                    <span className="br-hw-title">ข้อ 3</span>
                    <span className="br-hw-eq">
                      12 × 5 = <span>60</span>
                    </span>
                    <span className="br-hw-note">เฉลย: จำสูตรนี้ไว้!</span>
                    <span className="br-hw-tag">★ ออกสอบบ่อย</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </SemanticSection>

        {/* Features Accordion */}
        <SemanticSection className="br-sec" ariaLabel="จุดเด่นของเรา">
          <div className="br-inner">
            <div className="br-acc-grid">
              <div className="br-sec-head-left">
                <H2 className="br-label">จุดเด่นของเรา</H2>
                <P className="br-muted">สิ่งที่คุณได้ตั้งแต่วันแรก</P>
                <SemanticImg src="/landing-img/s/bee-lightbulb.svg" alt="" width={160} height={160} />
              </div>
              <div className="br-acc-list">
                {FEATURE_ITEMS.map((item, i) => {
                  const open = openFeature === i;
                  const panelId = `feature-panel-${i}`;
                  return (
                    <div key={item.title} className={`br-acc-item ${open ? 'br-acc-item-open' : ''}`}>
                      <button
                        type="button"
                        className="br-acc-btn"
                        aria-expanded={open}
                        aria-controls={panelId}
                        onClick={() => setOpenFeature(open ? -1 : i)}
                      >
                        <span className="br-acc-title-wrap">
                          <SemanticImg src={item.icon} alt="" width={44} height={44} />
                          <H3>{item.title}</H3>
                        </span>
                        <span className="br-acc-pm" aria-hidden="true">
                          {open ? '−' : '+'}
                        </span>
                      </button>
                      <div id={panelId} className={`br-acc-body ${open ? '' : 'br-acc-body-hidden'}`}>
                        <P>{item.body}</P>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </SemanticSection>

        {/* Curriculum */}
        <SemanticSection id="lessons" className="br-sec" ariaLabel="บทเรียนที่มี">
          <div className="br-inner">
            <div className="br-sec-head">
              <H2 className="br-label">บทเรียนที่มี</H2>
              <P className="br-muted">ภาค ก ครบ {PART_A_SUBJECT_COUNT} วิชา {PART_A_LESSON_COUNT} บทเรียน พร้อมภาค ข {MAJOR_COUNT} วิชาเอก และภาค ค</P>
            </div>
            <div className="br-les-grid">
              {CURRICULUM_SUBJECTS.map((sub) => (
                <SemanticArticle key={sub.name} className="br-les-card">
                  <div className="br-les-hd" style={{ background: sub.headerBg }}>
                    <SemanticImg src={sub.icon} alt="" width={54} height={54} />
                    <div>
                      <strong>{sub.name}</strong>
                      <span>{SUBJECT_LESSON_COUNT[sub.name] ?? sub.lessons.length} บทเรียน</span>
                    </div>
                  </div>
                  {sub.lessons.map((l) => (
                    <SemanticLink key={l.no} href="/login" className="br-les-row">
                      <span className="br-les-no">{l.no}</span>
                      <div>
                        <strong>{l.title}</strong>
                        <span>{l.sub}</span>
                      </div>
                      <span className="br-les-arrow" aria-hidden="true">
                        →
                      </span>
                    </SemanticLink>
                  ))}
                  <SemanticLink href="/login" className="br-les-more">
                    ดูบทเรียนทั้งหมด
                  </SemanticLink>
                </SemanticArticle>
              ))}
            </div>
            <div className="br-parts-extra">
              {PART_SUMMARY_CARDS.map((p) => (
                <SemanticArticle key={p.badge} className="br-part-card" style={{ background: p.bg }}>
                  <span className="br-tag" style={{ background: '#FFFFFF', border: '1px solid #2B1A10' }}>
                    {p.badge}
                  </span>
                  <H3>{p.title}</H3>
                  <P>{p.desc}</P>
                </SemanticArticle>
              ))}
            </div>
          </div>
        </SemanticSection>

        {/* Quote Banner */}
        <SemanticSection className="br-sec" ariaLabel="แรงบันดาลใจ">
          <div className="br-inner">
            <div className="br-card-shadow br-quote">
              <div>
                <H2>better 1% everyday</H2>
                <P>เก่งขึ้นวันละ 1%</P>
                <small>วันละนิด ก็ไปถึงวันสอบได้</small>
              </div>
              <SemanticImg src="/landing-img/s/prop-calendar-circled.svg" alt="" width={180} height={180} />
            </div>
          </div>
        </SemanticSection>

        {/* Pricing */}
        <SemanticSection className="br-sec" ariaLabel="แพ็กเกจราคา">
          <div className="br-inner">
            <div className="br-sec-head">
              <H2 className="br-label">เตรียมสอบง่ายๆ สบายกระเป๋า</H2>
              <P className="br-muted">จ่ายครั้งเดียว ไม่ต่ออายุเอง ชำระด้วยบัตรหรือพร้อมเพย์</P>
            </div>
            <div className="br-pr-grid">
              <SemanticArticle className="br-prc">
                <H3>รายเดือน</H3>
                <div className="br-prp">
                  <b>฿{pubCfg.pricing.month.toLocaleString('th-TH')}</b>
                  <span>/ {PASS_DAYS.month} วัน</span>
                </div>
                <P className="br-muted">ลองเริ่มเดือนเดียวก็ได้</P>
                <ul>
                  <li>✓ ฝึกไม่จำกัด ภาค ก ข และ ค</li>
                  <li>✓ เฉลยพร้อมเหตุผลทุกข้อ</li>
                  <li>✓ เขียนบน iPad ได้</li>
                </ul>
                <SemanticLink href={payOpen ? '/register' : LINE_OA_URL} external={!payOpen} className="br-btn br-btn-outline">
                  เริ่มด้วยรายเดือน
                </SemanticLink>
              </SemanticArticle>

              <SemanticArticle className="br-prc br-prc-best">
                <span className="br-prb">คุ้มสุด</span>
                <H3>รายปี</H3>
                <div className="br-prp">
                  <b>฿{pubCfg.pricing.year.toLocaleString('th-TH')}</b>
                  {pubCfg.pricing.yearList > pubCfg.pricing.year ? <s>฿{pubCfg.pricing.yearList.toLocaleString('th-TH')}</s> : null}
                  <span>/ {PASS_DAYS.year} วัน</span>
                </div>
                <P>{pubCfg.pricing.year < PASS_DAYS.year ? 'ไม่ถึงวันละบาท' : 'จ่ายครั้งเดียว'}</P>
                <ul>
                  <li>✓ ทุกอย่างเหมือนรายเดือน</li>
                  <li>✓ ประหยัดกว่าจ่ายรายเดือนเกือบครึ่ง</li>
                  <li>✓ ใช้ได้ยาวถึงวันสอบ</li>
                </ul>
                <SemanticLink href={payOpen ? '/register' : LINE_OA_URL} external={!payOpen} className="br-btn br-btn-dark">
                  เลือกรายปี
                </SemanticLink>
              </SemanticArticle>
            </div>
            <P className="br-pr-note">เข้าสู่ระบบแล้วใช้ฟรี {pubCfg.trialDays} วันก่อน ไม่ต้องใส่บัตร</P>
          </div>
        </SemanticSection>

        {/* FAQ */}
        <SemanticSection id="faq" className="br-sec" ariaLabel="คำถามที่พบบ่อย">
          <div className="br-inner">
            <div className="br-acc-grid">
              <div className="br-sec-head-left">
                <H2 className="br-label">คำถามที่พบบ่อย</H2>
                <P className="br-muted">ตอบให้ก่อนสมัคร</P>
                <SemanticImg src="/landing-img/s/bee-thinking.svg" alt="" width={160} height={160} />
              </div>
              <div className="br-acc-list">
                {faqItems.map((item, i) => {
                  const open = openFaq === i;
                  const panelId = `faq-panel-${i}`;
                  return (
                    <div key={item.q} className={`br-acc-item ${open ? 'br-acc-item-open' : ''}`}>
                      <button
                        type="button"
                        className="br-acc-btn"
                        aria-expanded={open}
                        aria-controls={panelId}
                        onClick={() => setOpenFaq(open ? -1 : i)}
                      >
                        <H3>{item.q}</H3>
                        <span className="br-acc-pm" aria-hidden="true">
                          {open ? '−' : '+'}
                        </span>
                      </button>
                      <div id={panelId} className={`br-acc-body ${open ? '' : 'br-acc-body-hidden'}`}>
                        <P>{item.a}</P>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </SemanticSection>
      </SemanticMain>

      <SemanticFooter className="br-footer" ariaLabel="ข้อมูลท้ายเว็บ">
        <div className="br-inner">
          <div className="br-ft-top">
            <div className="br-ft-left">
              <SemanticLink href="/" className="br-ft-logo" ariaLabel="BeeReady หน้าแรก">
                <SemanticImg src="/landing-img/BeeReady-White.svg" alt="BeeReady" width={154} height={42} />
              </SemanticLink>
              <SemanticNav className="br-ft-nav" ariaLabel="ลิงก์ท้ายเว็บ">
                <SemanticLink href="/about">เกี่ยวกับเรา</SemanticLink>
                <SemanticLink href="/faq">คำถามที่พบบ่อย</SemanticLink>
                <SemanticLink href="/contact">ติดต่อเรา</SemanticLink>
              </SemanticNav>
            </div>
            <SemanticLink href={LINE_OA_URL} external className="br-ft-line" ariaLabel={`สอบถามเพิ่มเติมทาง LINE ${SITE_CONFIG.lineOaHandle}`}>
              <svg viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#FFFFFF" d="M39 22.1C39 15.4 32.3 10 24 10S9 15.4 9 22.1c0 6 5.3 11 12.5 11.9.5.1 1.1.3 1.3.7.2.4.1 1 .1 1.4l-.2 1.3c-.1.4-.3 1.6 1.4.9 1.7-.7 9.3-5.5 12.7-9.4 2.2-2.4 2.2-4.8 2.2-6.8z" />
                <path fill="#06C755" d="M19.8 25.6h-3.4a.6.6 0 0 1-.6-.6v-5.7a.6.6 0 0 1 1.2 0v5.1h2.8a.6.6 0 0 1 0 1.2zm2-.6a.6.6 0 0 1-1.2 0v-5.7a.6.6 0 0 1 1.2 0V25zm5.8 0a.6.6 0 0 1-.4.6h-.2a.6.6 0 0 1-.5-.2l-2.6-3.6V25a.6.6 0 0 1-1.2 0v-5.7a.6.6 0 0 1 .4-.6h.2a.6.6 0 0 1 .5.2l2.6 3.6v-3.2a.6.6 0 0 1 1.2 0V25zm4.6-3.4a.6.6 0 0 1 0 1.2h-2.2v1.6h2.2a.6.6 0 0 1 0 1.2h-2.8a.6.6 0 0 1-.6-.6v-5.7a.6.6 0 0 1 .6-.6h2.8a.6.6 0 0 1 0 1.2H30v1.7h2.2z" />
              </svg>
              สอบถามเพิ่มเติม
            </SemanticLink>
          </div>
          <P className="br-ft-tag">
            เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว เรียน ฝึก และดูว่าต้องเน้นตรงไหน
          </P>
          <div className="br-ft-bot">
            <span>{copyright}</span>
            <SemanticLink href="/kru/privacy">นโยบายความเป็นส่วนตัว</SemanticLink>
            <SemanticLink href="/kru/terms">เงื่อนไขการใช้งาน</SemanticLink>
          </div>
        </div>
      </SemanticFooter>
    </div>
  );
}
