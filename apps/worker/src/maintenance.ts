/**
 * Maintenance mode: while the Worker's MAINTENANCE variable is "true", every app page answers with
 * a Thai maintenance page and every API call with a JSON error, both 503 with Retry-After.
 * /api/health keeps answering (with `maintenance: true`), so monitoring can tell "down for
 * maintenance" from "down". Static files (scripts, fonts, packs, icons) are still served; they are
 * useless without the pages and the API.
 *
 * MAINTENANCE is a Worker secret, not part of cloudflare.config.ts, so it can be switched without a
 * redeploy and a later deploy keeps it (cf deploy keeps existing secrets). See README.md,
 * "Maintenance mode".
 */

/** Seconds a client should wait before trying again. */
export const MAINTENANCE_RETRY_AFTER = 600;

/** On only for "true" (any case, spaces ignored); unset, "false" or anything else is off. */
export function maintenanceOn(flag: string | undefined): boolean {
  return flag?.trim().toLowerCase() === 'true';
}

/** The response for a request while maintenance is on, or null for one that is served as usual. */
export function maintenanceResponse(request: Request): Response | null {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/health') return null;
  const headers = {
    'Retry-After': String(MAINTENANCE_RETRY_AFTER),
    'Cache-Control': 'no-store',
  };
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return Response.json({ error: 'maintenance', retryAfter: MAINTENANCE_RETRY_AFTER }, { status: 503, headers });
  }
  return new Response(request.method === 'HEAD' ? null : MAINTENANCE_PAGE, {
    status: 503,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

/**
 * Self-contained: no script, no external file, so it renders even if the app's files changed.
 * Colours, font stack and the bee follow the app (tailwind.config.js, mascot.web.tsx).
 */
const MAINTENANCE_PAGE = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#FBF7EF">
<meta name="robots" content="noindex">
<title>ปิดปรับปรุงชั่วคราว · BeeReady</title>
<style>
html,body{margin:0;background:#FBF7EF;color:#141A2E;-webkit-text-size-adjust:100%}
body{font-family:NotoSansThai,"Noto Sans Thai",Thonburi,Tahoma,system-ui,sans-serif;line-height:1.65;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:24px 16px}
main{width:100%;max-width:440px;background:#fff;border:1px solid #E6E8EF;border-radius:24px;padding:28px 20px;text-align:center;box-sizing:border-box}
h1{margin:12px 0 4px;font-size:24px;line-height:38px;color:#0C1633}
p{margin:8px 0;font-size:16px;color:#3C4460}
.note{font-size:14px;color:#687089}
a.button{display:inline-block;margin-top:16px;min-height:48px;box-sizing:border-box;padding:11px 28px;border-radius:16px;background:#14224A;color:#fff;font-weight:700;text-decoration:none}
a.button:focus-visible{outline:3px solid #F5B400;outline-offset:2px}
</style>
</head>
<body>
<main>
<svg width="96" height="96" viewBox="0 0 120 120" role="img" aria-label="ผึ้งน้อย BeeReady">
<defs><clipPath id="b"><ellipse cx="60" cy="70" rx="35" ry="31"/></clipPath></defs>
<g fill="#E3EEFF" stroke="#14224A" stroke-width="3" stroke-linejoin="round"><path d="M44 46 C26 20 6 30 14 46 C20 58 36 56 44 50 Z"/><path d="M76 46 C94 20 114 30 106 46 C100 58 84 56 76 50 Z"/></g>
<g fill="none" stroke="#14224A" stroke-width="3" stroke-linecap="round"><path d="M50 42 C46 30 38 26 34 18"/><path d="M70 42 C74 30 82 26 86 18"/></g>
<circle cx="33" cy="16" r="5.5" fill="#F5B400" stroke="#14224A" stroke-width="3"/><circle cx="87" cy="16" r="5.5" fill="#F5B400" stroke="#14224A" stroke-width="3"/>
<ellipse cx="60" cy="70" rx="35" ry="31" fill="#F5B400"/>
<g clip-path="url(#b)" fill="#14224A"><rect x="20" y="84" width="80" height="7" rx="3"/><rect x="20" y="96" width="80" height="7" rx="3"/></g>
<ellipse cx="60" cy="70" rx="35" ry="31" fill="none" stroke="#14224A" stroke-width="3"/>
<ellipse cx="41" cy="72" rx="5" ry="3" fill="#FF8F6B" opacity="0.55"/><ellipse cx="79" cy="72" rx="5" ry="3" fill="#FF8F6B" opacity="0.55"/>
<circle cx="49" cy="59" r="6" fill="#14224A"/><circle cx="71" cy="59" r="6" fill="#14224A"/><circle cx="51" cy="57" r="2" fill="#fff"/><circle cx="73" cy="57" r="2" fill="#fff"/>
<path d="M54 76 Q60 74 66 76" fill="none" stroke="#14224A" stroke-width="3" stroke-linecap="round"/>
<g fill="#14224A"><circle cx="98" cy="62" r="2.5"/><circle cx="105" cy="54" r="3.5"/></g>
</svg>
<h1>ปิดปรับปรุงชั่วคราว</h1>
<p>BeeReady กำลังปรับปรุงระบบให้ดีขึ้น อีกสักครู่จะกลับมาให้ฝึกต่อได้</p>
<p class="note">ความคืบหน้าของคุณยังอยู่ครบ ไม่ต้องทำอะไรเพิ่ม</p>
<a class="button" href="">ลองอีกครั้ง</a>
</main>
</body>
</html>
`;
