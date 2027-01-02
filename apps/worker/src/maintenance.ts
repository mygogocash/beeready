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

/** Strict CSP for the self-contained HTML maintenance page (inline styles and inline SVG only). */
export const MAINTENANCE_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";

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
    headers: {
      ...headers,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': MAINTENANCE_CSP,
    },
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
<svg width="220" height="60" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" role="img" aria-label="BeeReady" viewBox="0 0 1100 300"><title>BeeReady</title><g transform="translate(12 34) scale(0.31475748194014447)"><g id="mascot"><path d="M375 137C368 94 344 59 319 51C301 92 229 85 238 33C246 -3 282 -9 310 10C368 32 393 81 401 126ZM479 126C493 75 512 40 560 18C589 -8 627 -3 635 31C647 80 586 96 558 53C538 59 513 89 507 135Z" fill="#4A2C1C"/><path d="M263 204C198 154 108 154 48 211C-50 306 11 445 135 486C135 542 191 571 237 555C249 625 308 677 401 686L429 713Q447 731 465 713L493 686C577 676 633 619 642 545C684 556 722 526 733 488C856 451 923 300 824 211C763 158 684 165 619 213C572 148 510 115 438 115C364 115 301 150 263 204Z" fill="#4A2C1C" fill-rule="nonzero"/><path d="M249 227C188 178 113 181 63 229C-16 307 32 422 138 462C149 422 191 398 234 384C213 333 221 271 249 227ZM632 235C696 180 772 193 813 234C888 310 834 424 735 462C733 406 678 377 642 369C661 322 655 283 632 235Z" fill="#D6EFFC"/><path d="M275 402C245 370 236 315 259 263C291 186 362 139 438 139C522 139 583 185 614 255C635 303 636 341 610 383C659 389 718 418 710 477C706 514 680 528 654 523C634 519 633 491 651 470C657 463 645 453 638 459L631 466Q628 451 619 447Q611 417 598 396C513 446 375 449 286 407Q269 431 263 453Q259 461 251 463Q244 467 242 478Q235 472 229 480Q226 484 230 489C243 506 242 533 220 536C172 545 139 489 169 449C195 414 253 396 275 402ZM272 462C366 505 516 501 607 455C614 468 617 487 618 514C515 563 368 564 260 520C259 499 263 478 272 462ZM272 582C371 620 519 620 612 576C593 622 546 657 481 664Q476 664 470 670L452 691Q447 698 441 691L421 670Q416 664 408 664C345 657 296 632 272 582Z" fill="#FFC93C"/><g fill="#4A2C1C"><ellipse cx="355" cy="290" rx="31.5" ry="41"/><ellipse cx="537" cy="284" rx="30.5" ry="41"/></g><g fill="#FFFFFF"><ellipse cx="338" cy="275" rx="11.4" ry="13" transform="rotate(18 338 275)"/><ellipse cx="521" cy="271" rx="11.4" ry="13" transform="rotate(22 521 271)"/></g><g fill="none" stroke="#4A2C1C" stroke-width="19" stroke-linecap="round"><path d="M335 217Q356 219 381 234M507 230Q528 215 550 212M415 336C427 358 471 359 482 333"/><path d="M297 334L289 351M321 336L313 352M571 328L564 342M595 326L588 341" stroke="#FFC7A1" stroke-width="16"/></g><path stroke="#FFC93C" stroke-width="23" fill="none" stroke-linecap="round" d="M807 128L840 80M870 166L927 126M903 219L956 207"/></g></g><g transform="translate(330 210) scale(.157 -.157)" fill="#2B1A10" stroke="#2B1A10" stroke-linejoin="round"><path transform="translate(0 0)" d="M77 0Q63 0 63 14V686Q63 700 77 700H353Q481 700 540 650Q599 600 599 514Q599 402 489 361V352Q622 317 622 189Q622 99 554 49T361 0ZM211 409H341C412 409 450 440 450 493C450 547 409 578 340 578H211ZM211 122H356C430 122 470 154 470 210C470 267 427 299 356 299H211Z" stroke-width="22"/><path transform="translate(658 0)" d="M296 -14Q222 -14 165.5 17.5Q109 49 77.5 106.5Q46 164 46 242L46 254Q46 332 77 389.5Q108 447 164 478.5Q220 510 294 510Q367 510 421 477.5Q475 445 505 387.5Q535 330 535 254L535 211L174 211Q176 160 212 128Q248 96 300 96Q353 96 378 119Q403 142 416 170L519 116Q505 90 478.5 59.5Q452 29 408 7.5Q364 -14 296 -14ZM175 305L407 305Q403 348 372.5 374Q342 400 293 400Q242 400 212 374Q182 348 175 305Z" stroke-width="32"/><path transform="translate(1226 0)" d="M296 -14Q222 -14 165.5 17.5Q109 49 77.5 106.5Q46 164 46 242L46 254Q46 332 77 389.5Q108 447 164 478.5Q220 510 294 510Q367 510 421 477.5Q475 445 505 387.5Q535 330 535 254L535 211L174 211Q176 160 212 128Q248 96 300 96Q353 96 378 119Q403 142 416 170L519 116Q505 90 478.5 59.5Q452 29 408 7.5Q364 -14 296 -14ZM175 305L407 305Q403 348 372.5 374Q342 400 293 400Q242 400 212 374Q182 348 175 305Z" stroke-width="32"/><path transform="translate(1785 0)" d="M66 0V686Q66 700 81 700H363C507 700 604 620 604 481C604 379 554 308 467 277L624 10Q630 0 617 0H467L326 251H203V0ZM203 377H350C422 377 464 413 464 477C464 541 422 577 348 577H203Z" stroke-width="22"/><path transform="translate(2421 0)" d="M296 -14Q222 -14 165.5 17.5Q109 49 77.5 106.5Q46 164 46 242L46 254Q46 332 77 389.5Q108 447 164 478.5Q220 510 294 510Q367 510 421 477.5Q475 445 505 387.5Q535 330 535 254L535 211L174 211Q176 160 212 128Q248 96 300 96Q353 96 378 119Q403 142 416 170L519 116Q505 90 478.5 59.5Q452 29 408 7.5Q364 -14 296 -14ZM175 305L407 305Q403 348 372.5 374Q342 400 293 400Q242 400 212 374Q182 348 175 305Z" stroke-width="32"/><path transform="translate(2991 0)" d="M224 -14Q171 -14 129 4.5Q87 23 62.5 58.5Q38 94 38 145Q38 196 62.5 230.5Q87 265 130.5 282.5Q174 300 230 300L366 300L366 328Q366 363 344 385.5Q322 408 274 408Q227 408 204 386.5Q181 365 174 331L58 370Q70 408 96.5 439.5Q123 471 167.5 490.5Q212 510 276 510Q374 510 431 461Q488 412 488 319L488 134Q488 104 516 104L556 104L556 0L472 0Q435 0 411 18Q387 36 387 66L387 67L368 67Q364 55 350 35.5Q336 16 306 1Q276 -14 224 -14ZM246 88Q299 88 332.5 117.5Q366 147 366 196L366 206L239 206Q204 206 184 191Q164 176 164 149Q164 122 185 105Q206 88 246 88Z" stroke-width="32"/><path transform="translate(3561 0)" d="M270 -14Q211 -14 159.5 15.5Q108 45 77 102Q46 159 46 240L46 256Q46 337 77 394Q108 451 159 480.5Q210 510 270 510Q315 510 345.5 499.5Q376 489 395 473Q414 457 424 439L442 439L442 700L568 700L568 0L444 0L444 60L426 60Q409 32 373.5 9Q338 -14 270 -14ZM308 96Q366 96 405 133.5Q444 171 444 243L444 253Q444 325 405.5 362.5Q367 400 308 400Q250 400 211 362.5Q172 325 172 253L172 243Q172 171 211 133.5Q250 96 308 96Z" stroke-width="32"/></g><defs><linearGradient id="tail-join" gradientUnits="userSpaceOnUse" x1="869" y1="260" x2="1004" y2="224" spreadMethod="pad"><stop offset="0%" stop-color="#FFC93C"/><stop offset="10%" stop-color="#FBC337"/><stop offset="20%" stop-color="#EDB228"/><stop offset="30%" stop-color="#DA971D"/><stop offset="42%" stop-color="#B7741C"/><stop offset="55%" stop-color="#8D521C"/><stop offset="67%" stop-color="#68391A"/><stop offset="79%" stop-color="#462715"/><stop offset="90%" stop-color="#321D11"/><stop offset="100%" stop-color="#2B1A10"/></linearGradient></defs><path id="y-with-underline" fill="url(#tail-join)" d="M990 130.4H1011.7Q1013.1 130.4 1013.8 132.2L1033 181.8L1051.8 132.2Q1052.5 130.4 1054.4 130.4H1076Q1078.65 130.4 1077.5 133.3L1043.1 218.6C1034.64 239.58 1018.9 245.44 995 244.8C875.5 241.6 739 240.5 631 254.4C614.42 256.534 611.24 232.156 627.6 230.1C735 216.6 880 218.3 995.7 221C1008.3 221.294 1015.38 218.14 1019.5 207.9L988.2 133.4Q986.94 130.4 990 130.4Z"/></svg>
<h1>ปิดปรับปรุงชั่วคราว</h1>
<p>BeeReady กำลังปรับปรุงระบบให้ดีขึ้น อีกสักครู่จะกลับมาให้ฝึกต่อได้</p>
<p class="note">ความคืบหน้าของคุณยังอยู่ครบ ไม่ต้องทำอะไรเพิ่ม</p>
<a class="button" href="">ลองอีกครั้ง</a>
</main>
</body>
</html>
`;
