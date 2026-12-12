import { headAnalyticsScript } from '@beeready/shared';
import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

import { WEB_ANALYTICS_TOKEN_BY_HOST } from '@/lib/config';

/**
 * Runs only in Node during static rendering.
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
 */
const ANALYTICS_SCRIPT = headAnalyticsScript(WEB_ANALYTICS_TOKEN_BY_HOST);

const ROUTE_SCRIPT = `(function(){try{var d=document.documentElement,p=location.pathname.replace(/\\/+$/,'')||'/',q=location.search;var has=!!localStorage.getItem('bee.profile.v1');var app={'/':1,'/practice':1,'/ranking':1,'/me':1,'/lesson':1,'/exam':1,'/results':1};var to=null;if(!has&&app[p])to='/welcome';else if(has&&p==='/welcome'&&!/[?&]edit=1/.test(q))to='/';if(to){d.classList.add('bee-redirecting');location.replace(to)}}catch(e){}})();`;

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
        <meta name="theme-color" content="#FBF7EF" />
        <title>BeeReady · เตรียมสอบ ก.พ. ภาค ก</title>
        <meta name="description" content="ฝึกข้อสอบ ก.พ. ภาค ก วันละนิด พร้อมข้อสอบเสมือนจริงแบบจับเวลา (ข้อสอบตัวอย่างที่เขียนขึ้นใหม่)" />
        <script dangerouslySetInnerHTML={{ __html: ROUTE_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: ANALYTICS_SCRIPT }} />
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
