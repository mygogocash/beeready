import { SITE_CONFIG, headAnalyticsScript } from '@beeready/shared';
import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

import { WEB_ANALYTICS_TOKEN_BY_HOST } from '@/lib/config';

/**
 * Runs only in Node during static rendering.
 *
 * Production (beeready.ing) is the ครูผู้ช่วย app only: the old ก.พ. v1 pages redirect to /kru/
 * there (they stay reachable on dev, staging and in e2e).
 *
 * The inline script runs before first paint and routes by the onboarding profile in localStorage
 * (written by src/lib/store.ts): first-time visitors go from the app pages to /welcome, onboarded
 * users skip /welcome (unless ?edit=1). #root stays hidden while the redirect happens, so the wrong
 * page never flashes. No React state is involved, so hydration is unaffected.
 *
 * LINE: the LIFF code is kept in src/lib (liff*.ts) but not started; the LIFF ?liff.state handling
 * that used to live here returns when LINE sign-in is switched on.
 *
 * ANALYTICS_SCRIPT (packages/shared headAnalyticsScript), also before first paint:
 * - with a stored PDPA choice it adds `bee-consent-set` to <html>, and BASE_CSS hides the consent
 *   banner that every static page contains, so it never flashes for returning visitors;
 * - on a host with a Web Analytics token (src/lib/config.ts) it adds Cloudflare's cookieless beacon.
 * PostHog is never in the HTML: it loads only after consent (src/lib/analytics.ts).
 *
 * Home-screen app: public/manifest.webmanifest and public/icons (tools/make-icons.mjs), plus the iOS
 * meta tags below. INSTALL_SCRIPT keeps Chrome's beforeinstallprompt event, which can fire before
 * the app's scripts load, for the "เพิ่มไว้หน้าจอหลัก" hint in ฉัน (src/lib/install.web.ts). There is
 * no service worker: the app already copes with being offline, and a cached app shell would outlive
 * deploys (see REPORT.md on pack versions).
 */
const ANALYTICS_SCRIPT = headAnalyticsScript(WEB_ANALYTICS_TOKEN_BY_HOST);

const ROUTE_SCRIPT = `(function(){try{var d=document.documentElement,p=location.pathname.replace(/\\/+$/,'')||'/',q=location.search,h=location.hash;try{var r0=new URLSearchParams(q).get('ref');if(r0&&!localStorage.getItem('beeready.ref')){var r=r0.trim().toLowerCase();if(/^[a-z0-9_-]{1,40}$/.test(r))localStorage.setItem('beeready.ref',r)}}catch(e){}var isGp=/[?&]app=gp(?:&|$)/.test(q);var isLanding=(p==='/'&&!isGp)||p==='/landing';if(isLanding){if(sessionStorage.getItem('bee.liff.signedOut')!=='1'){var u=navigator.userAgent||'';var inLiff=/Line\\/\\d+\\.\\d+\\.\\d+\\s+LIFF/.test(u)||(/Line\\/\\d+\\.\\d+\\.\\d+/.test(u)&&/[#&](access_token|context_token|id_token)=/.test(h))||/[?&]liff\\.state=/.test(q)||sessionStorage.getItem('LIFF_STORE:isInClient')==='1';if(inLiff){d.classList.add('bee-redirecting');location.replace('/login'+q+h);return}}return}var legacy={'/':1,'/practice':1,'/ranking':1,'/me':1,'/lesson':1,'/exam':1,'/results':1,'/welcome':1,'/placement':1,'/account':1};if(location.hostname===${JSON.stringify(SITE_CONFIG.prodHost)}&&legacy[p]&&!isGp){d.classList.add('bee-redirecting');location.replace('/kru/');return}var has=!!localStorage.getItem('bee.profile.v1');var app={'/':1,'/practice':1,'/ranking':1,'/me':1,'/lesson':1,'/exam':1,'/results':1};var to=null;if(!has&&app[p])to='/welcome';else if(has&&p==='/welcome'&&!/[?&]edit=1/.test(q))to='/';if(to){d.classList.add('bee-redirecting');location.replace(to)}}catch(e){}})();`;

const INSTALL_SCRIPT = `(function(){try{window.__beeInstall=null;var n=function(){dispatchEvent(new Event('bee:install'))};addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__beeInstall=e;n()});addEventListener('appinstalled',function(){window.__beeInstall=null;n()})}catch(e){}})();`;

const BASE_CSS = `
html,body{background:#FBF7EF;-webkit-text-size-adjust:100%}
body{font-family:NotoSansThai,"Noto Sans Thai",Thonburi,Tahoma,system-ui,sans-serif}
.bee-redirecting #root{visibility:hidden}
.bee-consent-set #consent-banner{display:none!important}
:focus-visible{outline:3px solid #F5B400;outline-offset:2px}
`;

export default function Root({ children }: PropsWithChildren) {
  const { headNodes, bodyNodes, htmlAttributes, bodyAttributes } = useServerDocumentContext();

  return (
    <html lang="th" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#FFF7E0" />
        <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
        <title>BeeReady · เตรียมสอบครูผู้ช่วย</title>
        <meta name="description" content="เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว บทเรียนสั้น ๆ ชุดฝึกพร้อมเฉลย และสรุปคะแนนเทียบเกณฑ์ 60% ครบทุกภาค · BeeReady by Formula L" />
        <link rel="icon" href="/favicon.ico" />
        <link rel="alternate" type="text/markdown" href={`${SITE_CONFIG.prodOrigin}/llms.txt`} title={`${SITE_CONFIG.name} AI & LLM Discovery Guide`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={SITE_CONFIG.name} />
        <meta property="og:locale" content="th_TH" />
        <meta property="og:title" content={`${SITE_CONFIG.name} · เตรียมสอบครูผู้ช่วย`} />
        <meta property="og:description" content="เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว บทเรียนสั้น ๆ ชุดฝึกพร้อมเฉลย และสรุปคะแนนเทียบเกณฑ์ 60% ครบทุกภาค · BeeReady by Formula L" />
        <meta property="og:url" content={`${SITE_CONFIG.prodOrigin}/`} />
        <meta property="og:image" content={`${SITE_CONFIG.prodOrigin}/og-image.png`} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:image:alt" content={`${SITE_CONFIG.name} — เตรียมสอบครูผู้ช่วย เรียนง่าย ฝึกแม่น รู้จุดที่ต้องเน้น`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={`${SITE_CONFIG.name} · เตรียมสอบครูผู้ช่วย`} />
        <meta name="twitter:description" content="เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว บทเรียนสั้น ๆ ชุดฝึกพร้อมเฉลย และสรุปคะแนนเทียบเกณฑ์ 60% ครบทุกภาค · BeeReady by Formula L" />
        <meta name="twitter:image" content={`${SITE_CONFIG.prodOrigin}/og-image.png`} />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <meta name="application-name" content={SITE_CONFIG.name} />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content={SITE_CONFIG.thaiName} />
        <script dangerouslySetInnerHTML={{ __html: ROUTE_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: ANALYTICS_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INSTALL_SCRIPT }} />
        <style dangerouslySetInnerHTML={{ __html: BASE_CSS }} />
        <ScrollViewStyleReset />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}
