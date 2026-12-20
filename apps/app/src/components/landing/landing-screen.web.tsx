import { useEffect, useState } from 'react';

import { useKruFonts } from '@/lib/fonts';

import {
  CURRICULUM_SUBJECTS,
  DEFAULT_PRICE_VALUES,
  EXAM_OPEN_ISO,
  FAQ_ITEMS,
  FEATURE_ITEMS,
  IPAD_BENEFITS,
  LANDING_JSON_LD,
  LINE_OA_URL,
  PART_SUMMARY_CARDS,
  SAMPLE_QUESTION,
  SCHEDULE_ITEMS,
  SITE_URL,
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

function getCountdownParts(nowMs: number) {
  const target = Date.parse(EXAM_OPEN_ISO);
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  return {
    d: pad2(diffSec / 86_400),
    h: pad2((diffSec % 86_400) / 3600),
    m: pad2((diffSec % 3600) / 60),
    s: pad2(diffSec % 60),
  };
}

/**
 * React 19 natively hoists `<link>` and `<meta>` tags rendered in the tree straight into `<head>`
 * during static SSR, ensuring canonical/hreflang/keywords appear in the exported HTML without
 * leaking them onto inner routes like `/kru/login`.
 */
function LandingHead() {
  return (
    <>
      <link rel="canonical" href={`${SITE_URL}/`} />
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
  useKruFonts();
  const [pickedChoice, setPickedChoice] = useState<number | null>(null);
  const [openFeature, setOpenFeature] = useState<number>(0);
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [countdown, setCountdown] = useState<{ d: string; h: string; m: string; s: string } | null>(null);
  const [prices, setPrices] = useState(DEFAULT_PRICE_VALUES);

  useEffect(() => {
    setCountdown(getCountdownParts(Date.now()));
    const timer = setInterval(() => setCountdown(getCountdownParts(Date.now())), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    fetch('/api/billing/status', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { prices?: { month?: { price: number; list: number }; year?: { price: number; list: number } } } | null) => {
        if (!alive || !json?.prices) return;
        setPrices({
          month: json.prices.month ?? DEFAULT_PRICE_VALUES.month,
          year: json.prices.year ?? DEFAULT_PRICE_VALUES.year,
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const pickedCorrect = pickedChoice !== null ? SAMPLE_QUESTION.choices[pickedChoice]?.correct === true : false;
  const cd = countdown ?? { d: '--', h: '--', m: '--', s: '--' };

  return (
    <div className="br-land" data-testid="landing-screen">
      <LandingHead />
      <LandingStyleSheet css={LANDING_CSS} />
      <JsonLdScript data={LANDING_JSON_LD} />

      <div className="br-hband">
        <SemanticHeader>
          <div className="br-inner">
            <SemanticNav className="br-nav" ariaLabel="เมนูหลัก">
              <SemanticLink href="/" className="br-brand" ariaLabel="BeeReady หน้าแรก">
                <SemanticImg src="/landing-img/BeeReady-Color.svg" alt="BeeReady" width={191} height={52} priority />
              </SemanticLink>
              <div className="br-nr">
                <SemanticLink href="/kru/login" className="br-login-link">
                  เข้าสู่ระบบ
                </SemanticLink>
                <SemanticLink href="/kru/login" className="br-btn br-btn-honey br-btn-sm">
                  สมัครฟรี 30 วัน
                </SemanticLink>
              </div>
            </SemanticNav>
          </div>
        </SemanticHeader>

        <SemanticSection className="s-hero" ariaLabel="แนะนำ BeeReady">
          <div className="br-inner">
            <div className="br-hero-grid">
              <div className="br-hero-copy">
                <H1>
                  เตรียมสอบครูผู้ช่วย
                  <br />
                  แบบง่าย ๆ ทีละก้าว
                </H1>
                <P className="br-lead">
                  เรียนสั้น ๆ ทำข้อสอบ แล้วอ่านเฉลยพร้อมเหตุผล ครบทั้งภาค ก ข และ ค ในที่เดียว เริ่มวันนี้ ฟรี 30 วัน ไม่ต้องใช้บัตรเครดิต
                </P>
                <div className="br-ctas">
                  <SemanticLink href="/free" className="br-btn br-btn-dark">
                    ลองทำข้อสอบฟรี 1 ชุดเต็ม
                  </SemanticLink>
                  <SemanticLink href="/kru/login" className="br-btn br-btn-outline">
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
                      <strong>{pickedCorrect ? 'ถูกต้อง! เก่งมาก' : 'ใกล้แล้ว คำตอบที่ถูกคือ ข. 850 บาท'}</strong>
                      <span>{SAMPLE_QUESTION.correctExplanation}</span>
                    </div>
                    <SemanticLink href="/kru/login" className="br-btn br-btn-dark br-btn-sm">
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
            </div>
          </div>
        </SemanticSection>

        {/* Schedule */}
        <SemanticSection className="br-sec" ariaLabel="กำหนดการสมัครและสอบ">
          <div className="br-inner">
            <div className="br-sec-head">
              <H2 className="br-label">กำหนดการสมัครและสอบ</H2>
              <P className="br-muted">วันที่ตัวอย่างจากปฏิทินในแอป (ร่าง รอเช็กกับประกาศทางการ)</P>
            </div>
            <div className="br-ag-list">
              {SCHEDULE_ITEMS.map((item) => (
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
                <SemanticLink href="/kru/login" className="br-btn br-btn-dark">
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
              <P className="br-muted">ภาค ก ครบ 3 วิชา 12 บทเรียน พร้อมภาค ข 14 วิชาเอก และภาค ค</P>
            </div>
            <div className="br-les-grid">
              {CURRICULUM_SUBJECTS.map((sub) => (
                <SemanticArticle key={sub.name} className="br-les-card">
                  <div className="br-les-hd" style={{ background: sub.headerBg }}>
                    <SemanticImg src={sub.icon} alt="" width={54} height={54} />
                    <div>
                      <strong>{sub.name}</strong>
                      <span>{sub.count}</span>
                    </div>
                  </div>
                  {sub.lessons.map((l) => (
                    <SemanticLink key={l.no} href="/kru/login" className="br-les-row">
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
                  <SemanticLink href="/kru/login" className="br-les-more">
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
                  <b>฿{prices.month.price.toLocaleString('th-TH')}</b>
                  <span>/ 30 วัน</span>
                </div>
                <P className="br-muted">ลองเริ่มเดือนเดียวก็ได้</P>
                <ul>
                  <li>✓ ฝึกไม่จำกัด ภาค ก ข และ ค</li>
                  <li>✓ เฉลยพร้อมเหตุผลทุกข้อ</li>
                  <li>✓ เขียนบน iPad ได้</li>
                </ul>
                <SemanticLink href="/kru/login" className="br-btn br-btn-outline">
                  เริ่มด้วยรายเดือน
                </SemanticLink>
              </SemanticArticle>

              <SemanticArticle className="br-prc br-prc-best">
                <span className="br-prb">คุ้มสุด</span>
                <H3>รายปี</H3>
                <div className="br-prp">
                  <b>฿{prices.year.price.toLocaleString('th-TH')}</b>
                  {prices.year.list > prices.year.price ? <s>฿{prices.year.list.toLocaleString('th-TH')}</s> : null}
                  <span>/ 365 วัน</span>
                </div>
                <P>ไม่ถึงวันละบาท</P>
                <ul>
                  <li>✓ ทุกอย่างเหมือนรายเดือน</li>
                  <li>✓ ประหยัดกว่าจ่ายรายเดือนเกือบครึ่ง</li>
                  <li>✓ ใช้ได้ยาวถึงวันสอบ</li>
                </ul>
                <SemanticLink href="/kru/login" className="br-btn br-btn-dark">
                  เลือกรายปี
                </SemanticLink>
              </SemanticArticle>

              <SemanticArticle className="br-prc">
                <H3>ซื้อเฉพาะบทเรียน</H3>
                <div className="br-prp">
                  <b>เลือกเอง</b>
                  <span>ทีละบท</span>
                </div>
                <P className="br-muted">จ่ายเฉพาะบทที่อยากเรียน</P>
                <ul>
                  <li>✓ เลือกจากบทเรียนทั้ง 12 บทของภาค ก</li>
                  <li>✓ เฉลยพร้อมเหตุผลทุกข้อในบทที่ซื้อ</li>
                  <li>✓ ดูราคาแต่ละบทก่อนซื้อ</li>
                </ul>
                <SemanticLink href="#lessons" className="br-btn br-btn-outline">
                  ดูบทเรียนเพื่อเลือก
                </SemanticLink>
              </SemanticArticle>
            </div>
            <P className="br-pr-note">เข้าสู่ระบบแล้วใช้ฟรี 30 วันก่อน ไม่ต้องใส่บัตร</P>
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
                {FAQ_ITEMS.map((item, i) => {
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
                <SemanticLink href="/kru/about">เกี่ยวกับเรา</SemanticLink>
                <SemanticLink href="/kru/faq">คำถามที่พบบ่อย</SemanticLink>
                <SemanticLink href="/kru/contact">ติดต่อเรา</SemanticLink>
              </SemanticNav>
            </div>
            <SemanticLink href={LINE_OA_URL} external className="br-ft-line">
              แอดไลน์ @614mmwyf
            </SemanticLink>
          </div>
          <P className="br-ft-tag">
            เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว เรียน ฝึก และดูว่าต้องเน้นตรงไหน
          </P>
          <div className="br-ft-bot">
            <span>© 2026 BeeReady</span>
            <SemanticLink href="/kru/privacy">นโยบายความเป็นส่วนตัว</SemanticLink>
            <SemanticLink href="/kru/terms">เงื่อนไขการใช้งาน</SemanticLink>
          </div>
        </div>
      </SemanticFooter>
    </div>
  );
}
