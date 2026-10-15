/**
 * The second step of signing in: a six-digit authenticator code or a single-use recovery code.
 * Shared by the login flow and the security settings so both apply the same replay rules.
 */
import { createHash } from "node:crypto";
import type pg from "pg";
import type { FieldCipher } from "./security.js";
import { newRecoveryCodes, normaliseRecoveryCode, verifyTotp } from "./totp.js";

export const recoveryHash = (code: string): Buffer =>
  createHash("sha256").update(normaliseRecoveryCode(code)).digest();

/** Replace all recovery codes with eight fresh ones (hashes stored); the plain codes are returned once. */
export async function issueRecoveryCodes(
  client: Pick<pg.PoolClient, "query">,
  userId: string,
): Promise<string[]> {
  const codes = newRecoveryCodes();
  await client.query("DELETE FROM mfa_recovery_codes WHERE user_id = $1", [userId]);
  for (const c of codes) {
    await client.query("INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1, $2)", [
      userId,
      recoveryHash(c),
    ]);
  }
  return codes;
}

/**
 * True when `code` is a valid authenticator code for this user (each 30-second step counts once, so a
 * code seen over a shoulder a moment ago is dead) or an unused recovery code, which is then spent.
 */
export async function checkSecondFactor(
  db: Pick<pg.Pool, "query">,
  cipher: FieldCipher,
  userId: string,
  code: string,
): Promise<boolean> {
  const { rows } = await db.query<{ totp_secret: string | null; totp_enabled_at: Date | null }>(
    "SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1",
    [userId],
  );
  const u = rows[0];
  if (!u?.totp_secret || !u.totp_enabled_at) return false;
  const trimmed = code.trim();
  if (/^\d{6}$/.test(trimmed)) {
    const step = verifyTotp(cipher.decrypt(u.totp_secret, "user.totp"), trimmed);
    if (step === null) return false;
    const r = await db.query(
      `UPDATE users SET totp_last_step = $2
        WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)`,
      [userId, step],
    );
    return (r.rowCount ?? 0) === 1;
  }
  const r = await db.query(
    `UPDATE mfa_recovery_codes SET used_at = now()
      WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
    [userId, recoveryHash(trimmed)],
  );
  return (r.rowCount ?? 0) === 1;
}
