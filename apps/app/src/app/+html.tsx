import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

/**
 * Runs only in Node during static rendering.
 *
 * The inline script runs before first paint: when LINE opens the endpoint URL with ?liff.state=...
 * (a deep link like https://liff.line.me/<id>/practice), liff.init() will location.replace() to the
 * real path. Hiding #root until then avoids flashing the home screen. No React state is involved,
 * so hydration is unaffected.
 */
const LIFF_REDIRECT_SCRIPT = `(function(){try{if(/[?&]liff\\.state=/.test(location.search)){document.documentElement.classList.add('liff-redirecting')}}catch(e){}})();`;

const BASE_CSS = `
html,body{background:#FFF9E8}
.liff-redirecting #root{visibility:hidden}
.liff-redirecting body::after{content:"";position:fixed;left:50%;top:45%;width:28px;height:28px;margin:-14px;border-radius:50%;border:3px solid #F5B700;border-top-color:transparent;animation:bee-spin .8s linear infinite}
@keyframes bee-spin{to{transform:rotate(360deg)}}
`;

export default function Root({ children }: PropsWithChildren) {
  const { headNodes, bodyNodes, htmlAttributes, bodyAttributes } = useServerDocumentContext();

  return (
    <html lang="th" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#FFF9E8" />
        <script dangerouslySetInnerHTML={{ __html: LIFF_REDIRECT_SCRIPT }} />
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
