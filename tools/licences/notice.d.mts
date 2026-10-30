// Types for notice.mjs (the generator is plain ESM; these declarations let the TypeScript tests import it).
export interface Credit {
  /** the start of the Item cell of the matching row in LICENCES.md */
  match: string;
  name: string;
  licence: string;
  credit: string;
}
export const CREDITS_PATH: string;
export const NOTICE_PATH: string;
export const CREDITS_TS_PATH: string;
export function loadCredits(): Credit[];
export function renderNotice(credits: Credit[]): string;
export function renderCreditsTs(credits: Credit[]): string;
