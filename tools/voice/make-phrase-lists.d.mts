// Types for make-phrase-lists.mjs (the generator is plain ESM; these declarations let the TypeScript tests import it).
export const PHRASES_PATH: string;
export function listPath(lang: string): string;
/** The Markdown recording list for one language, from the parsed phrases.json. */
export function render(data: unknown, lang: string): string;
