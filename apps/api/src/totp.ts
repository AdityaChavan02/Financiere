/**
 * Time-based one-time passwords (RFC 6238, HMAC-SHA1, 6 digits, 30 s) with the built-in crypto module.
 * This is the format every authenticator app understands; there is nothing here to choose or tune.
 */
import { createHmac, randomBytes } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/[\s=-]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function newTotpSecret(): string {
  return base32Encode(randomBytes(20)); // 160 bits, the size RFC 4226 recommends
}

export function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const off = (h[h.length - 1] as number) & 15;
  const code =
    (((h[off] as number) & 0x7f) << 24) |
    (((h[off + 1] as number) & 0xff) << 16) |
    (((h[off + 2] as number) & 0xff) << 8) |
    ((h[off + 3] as number) & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

export function stepAt(ms: number): number {
  return Math.floor(ms / 1000 / STEP_SECONDS);
}

/**
 * Returns the step the code matched (so the caller can refuse a replay of the same step), or null.
 * One step either side is accepted for clock drift.
 */
export function verifyTotp(base32Secret: string, code: string, nowMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  let secret: Buffer;
  try {
    secret = base32Decode(base32Secret);
  } catch {
    return null;
  }
  const now = stepAt(nowMs);
  let hit: number | null = null;
  for (const s of [now - 1, now, now + 1]) {
    // compare every candidate so timing does not say which step matched
    if (hotp(secret, s) === code && hit === null) hit = s;
  }
  return hit;
}

export function otpauthUri(secret: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

/** Eight single-use codes, ten characters each, no look-alike letters. */
export function newRecoveryCodes(n = 8): string[] {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from({ length: n }, () => {
    const b = randomBytes(10);
    let s = "";
    for (const byte of b) s += alphabet[byte % alphabet.length];
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

export function normaliseRecoveryCode(s: string): string {
  return s.replace(/[\s-]/g, "").toUpperCase();
}
