import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { type PropsWithChildren, isValidElement } from 'react';

import { robotsMetaContent } from '@beeready/shared';

import { APP_METADATA } from '@/lib/metadata';

/**
 * Runs only in Node during static rendering.
 *
 * The inline script runs before first paint and routes by the onboarding profile in localStorage
 * (written by src/lib/store.ts):
 * - / is the public landing page. Onboarded users (a profile on this device) go to /home instead,
 *   so returning learners never see it; everyone else, crawlers included, gets the landing page as
 *   plain static HTML with no redirect.
 * - First-time visitors go from the app pages that need a profile (/home, the tabs, /lesson) to
 *   /welcome. /exam and /results work without one (the landing page's "ทำข้อสอบจำลอง" opens the
 *   mock exam straight away, and a reload must not lose it).
 * - Onboarded users skip /welcome (unless ?edit=1).
 * #root stays hidden while the redirect happens, so the wrong page never flashes. No React state is
 * involved, so hydration is unaffected. Public pages other than / (/faq, /contact, …) never redirect.
 * <title>, description and the social tags: a public page exports generateMetadata (src/lib/metadata.ts)
 * and Expo Router puts its tags in headNodes. Every other page (the app screens, 404) gets AppHead:
 * the same link-preview card, but noindex (and nofollow too outside the production build).
 *
 * LINE: the LIFF code is kept in src/lib (liff*.ts) but not started; the LIFF ?liff.state handling
 * that used to live here returns when LINE sign-in is switched on.
 *
 * Home-screen app: public/manifest.webmanifest and public/icons (tools/make-icons.mjs), plus the iOS
 * meta tags below. INSTALL_SCRIPT keeps Chrome's beforeinstallprompt event, which can fire before
 * the app's scripts load, for the "เพิ่มไว้หน้าจอหลัก" hint in ฉัน (src/lib/install.web.ts). There is
 * no service worker: the app already copes with being offline, and a cached app shell would outlive
 * deploys (see REPORT.md on pack versions).
 */
const ROUTE_SCRIPT = `(function(){try{var d=document.documentElement,p=location.pathname.replace(/\\/+$/,'')||'/',q=location.search;var has=!!localStorage.getItem('bee.profile.v1');var app={'/home':1,'/practice':1,'/ranking':1,'/me':1,'/lesson':1};var to=null;if(!has&&app[p])to='/welcome';else if(has&&p==='/')to='/home'+q;else if(has&&p==='/welcome'&&!/[?&]edit=1/.test(q))to='/home';if(to){d.classList.add('bee-redirecting');location.replace(to)}}catch(e){}})();`;

const INSTALL_SCRIPT = `(function(){try{window.__beeInstall=null;var n=function(){dispatchEvent(new Event('bee:install'))};addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__beeInstall=e;n()});addEventListener('appinstalled',function(){window.__beeInstall=null;n()})}catch(e){}})();`;

const BASE_CSS = `
html,body{background:#FBF7EF;-webkit-text-size-adjust:100%}
body{font-family:NotoSansThai,"Noto Sans Thai",Thonburi,Tahoma,system-ui,sans-serif}
.bee-redirecting #root{visibility:hidden}
:focus-visible{outline:3px solid #F5B400;outline-offset:2px}
summary{list-style:none}summary::-webkit-details-marker{display:none}
`;

/** Head tags for pages without their own metadata: the app screens, which are not for search engines. */
function AppHead() {
  const m = APP_METADATA;
  const image = m.openGraph.images[0]!;
  return (
    <>
      <title>{m.title}</title>
      <meta name="description" content={m.description} />
      <meta name="robots" content={robotsMetaContent(m.robots)} />
      <meta property="og:type" content={m.openGraph.type} />
      <meta property="og:site_name" content={m.openGraph.siteName} />
      <meta property="og:locale" content={m.openGraph.locale} />
      <meta property="og:title" content={m.openGraph.title} />
      <meta property="og:description" content={m.openGraph.description} />
      <meta property="og:url" content={m.openGraph.url} />
      <meta property="og:image" content={image.url} />
      <meta property="og:image:width" content={String(image.width)} />
      <meta property="og:image:height" content={String(image.height)} />
      <meta property="og:image:alt" content={image.alt} />
      <meta name="twitter:card" content={m.twitter.card} />
      <meta name="twitter:title" content={m.twitter.title} />
      <meta name="twitter:description" content={m.twitter.description} />
      <meta name="twitter:image" content={image.url} />
    </>
  );
}

export default function Root({ children }: PropsWithChildren) {
  const { headNodes, bodyNodes, htmlAttributes, bodyAttributes } = useServerDocumentContext();
  const hasMetadata = (headNodes as unknown[]).some((node) => isValidElement(node) && node.type === 'title');

  return (
    <html lang="th" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#FBF7EF" />
        {hasMetadata ? null : <AppHead />}
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <meta name="application-name" content="BeeReady" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="บีเรดดี้" />
        <script dangerouslySetInnerHTML={{ __html: ROUTE_SCRIPT }} />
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
