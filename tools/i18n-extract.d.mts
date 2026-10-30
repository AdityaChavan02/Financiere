// Types for i18n-extract.mjs (plain ESM; these declarations let the TypeScript tests import it).
export function screenStrings(srcDir?: string): Map<string, Set<string>>;
export function check(found: Map<string, Set<string>>, registry: string[]): { unregistered: string[]; unused: string[] };
export function coverage(registry: string[], catalogueDir?: string): Record<string, { translated: number; of: number }>;
