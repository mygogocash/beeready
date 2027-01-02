/**
 * Opens the printable A4 pages of one lesson, every lesson, or a practice set (question paper and
 * answer sheet), all on paid plans, in a new tab and starts
 * the print dialog, where the learner prints or saves a PDF. The pages themselves come from
 * renderPrintHtml and renderSetPrintHtml (packages/shared/src/kru/print.ts, print-set.ts); this file only fetches the data and writes
 * the document. Web only: the app is a web export.
 *
 * The tab is opened at once, inside the tap, so a popup blocker lets it through; it shows a short
 * "กำลังเตรียม…" note until the lesson arrives.
 */
import { PRINT_BEES, type PrintAssets, type PrintBee, type PrintMode, renderPrintHtml } from '@beeready/shared/kru/print';
import { type PrintSetParts, renderSetPrintHtml } from '@beeready/shared/kru/print-set';
import { Platform } from 'react-native';

import { ApiError } from './api';
import { kruApi, loadErrorMessage } from './kru-api';
import { isLikelyLiffClient } from './liff-client-detect';
import { type PrintTable, renderTableHtml } from './table-print';

/** Static files served from apps/app/public/print/ (colour logo, bee stickers) and /fonts/ (subsetted WOFF2). */
export function printAssets(origin: string = window.location.origin): PrintAssets {
  const u = (f: string) => `${origin}/print/${f}`;
  const font = (f: string) => `${origin}/fonts/${f}`;
  return {
    logo: u('logo.svg'),
    fonts: { sarabun400: font('Sarabun_400Regular.woff2'), sarabun700: font('Sarabun_700Bold.woff2'), grotesk700: font('SpaceGrotesk_700Bold.woff2') },
    bees: Object.fromEntries(PRINT_BEES.map((b) => [b, u(`bee-${b}.webp`)])) as Record<PrintBee, string>,
  };
}

const WAIT_HTML =
  '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>BeeReady</title></head><body style="font:16px sans-serif;color:#3E2415;display:flex;align-items:center;justify-content:center;height:90vh">กำลังเตรียมหน้าพิมพ์…</body></html>';

/** Deterrent only: blurs the on-screen preview when the tab loses focus, blocks right click and Print Screen. Printing itself is unaffected. */
const PRINT_GUARD = `<style>@media screen{html.g body{filter:blur(18px)}body{-webkit-user-select:none;user-select:none}}</style><script>(function(){var r=document.documentElement;function b(o){r.classList.toggle('g',o)}window.addEventListener('blur',function(){b(true)});window.addEventListener('focus',function(){b(false)});document.addEventListener('contextmenu',function(e){e.preventDefault()});window.addEventListener('keyup',function(e){if(e.key==='PrintScreen'){b(true);try{navigator.clipboard.writeText('BeeReady')}catch(x){}setTimeout(function(){b(false)},1500)}})})()</script>`;

function writeDoc(w: Window, html: string) {
  w.document.open();
  w.document.write(html);
  w.document.close();
}

export type PrintTarget =
  /** `highlight: false` prints the plain version of the lesson pages. */
  { lessonId: string; highlight?: boolean } | { all: true; part?: 'a' | 'b' | 'c'; highlight?: boolean } | { setId: string; parts: PrintSetParts }
  /** A word list or flashcard table that is already on screen. */
  | { table: PrintTable; userName: string };

/** Fetches what `target` needs and returns how to draw it (kept apart, so each failure has its own message). */
async function loadPrint(target: PrintTarget, mode: PrintMode, owner?: string): Promise<() => string> {
  if ('table' in target) return () => renderTableHtml(target.table, mode, printAssets(), target.userName);
  if ('setId' in target) {
    const data = await kruApi.printSet(target.setId, owner);
    const setUrl = `${window.location.host}/kru/set?id=${encodeURIComponent(target.setId)}`;
    return () => renderSetPrintHtml(data.set, { mode, userName: data.userName, assets: printAssets(), parts: target.parts, setUrl });
  }
  const data = 'all' in target ? await kruApi.printAll(owner, target.part) : await kruApi.printLesson(target.lessonId, owner);
  return () => renderPrintHtml(data.lessons, { mode, userName: data.userName, assets: printAssets(), highlight: target.highlight });
}

/**
 * Prints `target` in `mode`. Returns an error message for the page to show (popup blocked, no
 * access, paid only), or null when the print tab opened.
 */
export async function openPrint(target: PrintTarget, mode: PrintMode, owner?: string): Promise<string | null> {
  // The phone app has a `window` without `open`.
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.open !== 'function') {
    return 'พิมพ์ได้บนเว็บ เปิด beeready.ing ในเบราว์เซอร์';
  }
  // LINE's in-app browser has no print dialog.
  if (isLikelyLiffClient()) return 'ในแอป LINE พิมพ์ไม่ได้ เปิด beeready.ing ในเบราว์เซอร์';
  const w = window.open('', '_blank');
  if (!w) return 'เบราว์เซอร์บล็อกหน้าต่างใหม่ อนุญาตป๊อปอัปแล้วลองอีกครั้ง';
  try {
    w.opener = null;
  } catch {
    // Some browsers refuse; the tab only shows our own document anyway.
  }
  if (!w.closed) writeDoc(w, WAIT_HTML);
  let render: () => string;
  try {
    render = await loadPrint(target, mode, owner);
  } catch (e) {
    if (!w.closed) w.close();
    if (e instanceof ApiError && e.code === 'paid_only') return 'พิมพ์ได้เฉพาะแพ็กเกจแบบชำระเงิน';
    return loadErrorMessage(e, 'เปิดหน้าพิมพ์ไม่สำเร็จ ลองอีกครั้ง');
  }
  if (w.closed) return 'หน้าต่างพิมพ์ถูกปิดก่อนข้อมูลโหลดเสร็จ ลองอีกครั้ง';
  try {
    const html = render();
    const bodyClose = html.toLowerCase().lastIndexOf('</body>');
    if (bodyClose === -1) throw new Error('print document missing closing </body>');
    writeDoc(w, `${html.slice(0, bodyClose)}${PRINT_GUARD}${html.slice(bodyClose)}`);
  } catch (e) {
    try {
      if (!w.closed) w.close();
    } catch {
      // ignore close errors
    }
    return loadErrorMessage(e, 'เตรียมหน้าพิมพ์ไม่สำเร็จ ลองอีกครั้ง');
  }
  return null;
}
