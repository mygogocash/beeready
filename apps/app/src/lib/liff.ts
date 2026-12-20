/**
 * Native stub. LIFF only exists in the LINE in-app browser (web), so native builds never import
 * @line/liff. Metro picks liff.web.ts on web.
 */
import type { LiffStatus, LiffTokens } from './liff.types';

export type { LiffStatus, LiffTokens } from './liff.types';

export const bootUrl: string = '';
export const isLiffRedirect: boolean = false;
export const liffStartedAt: number = 0;
export const liffReadyAt: number | undefined = undefined;

const DISABLED: LiffStatus = { state: 'disabled' };

export function startLiff(): void {}
export function getLiffStatus(): LiffStatus {
  return DISABLED;
}
export function getServerLiffStatus(): LiffStatus {
  return DISABLED;
}
export function subscribeLiff(_listener: () => void): () => void {
  return () => {};
}
export function isLikelyLiffClient(): boolean {
  return false;
}
export function isInsideLineClient(): boolean {
  return false;
}
export function openExternalUrl(_url: string): void {}
export function getLiffTokens(): LiffTokens | null {
  return null;
}
