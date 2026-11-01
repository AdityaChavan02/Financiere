/**
 * Cryptographic helpers. Everything uses Node's built-in `node:crypto` or the audited argon2 binding;
 * no home-grown primitives.
 *
 *  - Passwords: argon2id (memory-hard), parameters from the library's OWASP-aligned defaults.
 *  - Session tokens: 32 random bytes; only the SHA-256 is stored, so a leaked database cannot be replayed.
 *  - Field encryption: AES-256-GCM with a fresh random 96-bit nonce per value and a context string
 *    bound as AAD, so a ciphertext copied into another column or row fails to decrypt.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

// --- passwords ------------------------------------------------------------------------------

export async function hashPassword(password: string): Promise<string> {
  return hash(password, { algorithm: 2 /* Argon2id */, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

/**
 * Unknown users still cost one real argon2 verification (against a hash we make once at first use),
 * so response time does not reveal which email addresses have accounts.
 */
let dummyHash: Promise<string> | undefined;

export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  try {
    if (stored === null) {
      dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
      await verify(await dummyHash, password);
      return false;
    }
    return await verify(stored, password);
  } catch {
    return false;
  }
}

// --- sessions -------------------------------------------------------------------------------

export function newSessionToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

// --- field encryption -----------------------------------------------------------------------

export class FieldCipher {
  private readonly key: Buffer;

  constructor(keyMaterial: string) {
    const raw = /^[0-9a-fA-F]{64}$/.test(keyMaterial)
      ? Buffer.from(keyMaterial, "hex")
      : Buffer.from(keyMaterial, "base64");
    if (raw.length !== 32) throw new Error("FIELD_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64)");
    this.key = raw;
  }

  /** Encrypt `plain`; `context` (e.g. "person.pan") is authenticated but not secret. Output: v1.<b64url>. */
  encrypt(plain: string, context: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(context, "utf8"));
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${Buffer.concat([nonce, tag, body]).toString("base64url")}`;
  }

  /** Binary variant for files: nonce(12) | tag(16) | ciphertext. `context` binds the blob to one record. */
  encryptBuffer(plain: Buffer, context: string): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(context, "utf8"));
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]);
  }

  decryptBuffer(sealed: Buffer, context: string): Buffer {
    if (sealed.length < 28) throw new Error("Ciphertext too short");
    const decipher = createDecipheriv("aes-256-gcm", this.key, sealed.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(sealed.subarray(12, 28));
    return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
  }

  /**
   * A keyed fingerprint of `plain` (HMAC-SHA256 under this install's key), for finding out whether a sealed value is
   * the same as another without opening every one. It reveals nothing without the key, and changes if the key changes.
   */
  fingerprint(plain: string, context: string): string {
    return createHmac("sha256", this.key).update(`${context}|${plain}`).digest("hex");
  }

  decrypt(sealed: string, context: string): string {
    if (!sealed.startsWith("v1.")) throw new Error("Unsupported ciphertext version");
    const data = Buffer.from(sealed.slice(3), "base64url");
    if (data.length < 12 + 16) throw new Error("Ciphertext too short");
    const decipher = createDecipheriv("aes-256-gcm", this.key, data.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
  }
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Seconds to wait after this many wrong passwords in a row: none for four, then 30, 60, 120 ... up to 15 minutes. Nothing is ever wiped. */
export function loginWaitSeconds(wrongInARow: number): number {
  return wrongInARow < 5 ? 0 : Math.min(900, 30 * 2 ** (wrongInARow - 5));
}
