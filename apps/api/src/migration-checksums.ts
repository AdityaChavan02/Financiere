/**
 * Migration files are checksummed when applied, and a changed file blocks startup. Seven early files had comments
 * reworded after some installs had already applied them; those installs recorded the checksum of the original
 * text. Only the comments changed, never the SQL, so the original checksum is accepted for exactly these files.
 */
export const LEGACY_CHECKSUMS: Record<string, string> = {
  "004_import_map.sql": "d72bf23f7478d45da2e2b86beee81fb6599b5dbb70ee1d43e6405699a1abafe7",
  "007_organise.sql": "7341f61350ed9468afd2d01cd8189fd822caf61d9339aa65842ffd522cacf36c",
  "008_typed_accounts.sql": "cc89819cec8c33036f66d832719ad345d231ecd910597afc8a67109e0c7662b8",
  "009_goals_recurring.sql": "091bb6cad30b24f5f599df7c1f79a15fcb891b2d455ba6e351663f89e2245a70",
  "010_budget_transfers_rules.sql": "c515c71d36ac9bcd59e2731ee5d7fdd14a576f4512a5c73093112a0543df2f92",
  "011_investments.sql": "71dee69b7cc068cef9a3268e8edf2c9d0b89b87072fd0fefa890688245c96de4",
  "012_import_sessions.sql": "9efdea13a5d8716a18765555f922b2d8d343a4ca91360b35964b1e3c80e61d08",
};

/** True if the checksum recorded when a migration was applied still describes the file on disk. */
export function checksumStillValid(file: string, recorded: string, current: string): boolean {
  return recorded === current || recorded === LEGACY_CHECKSUMS[file];
}
