/**
 * What the Windows app knows about its licence, handed to the engine by the shell when it starts (it has already
 * checked the signature and the dates). The window shows a warning in the last days and in the grace days after; this
 * only reports, it never decides anything. Without the shell (a server, the tests) there is no licence to report.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "./app.js";

const Status = z.object({
  state: z.enum(["valid", "expiring", "grace", "expired"]),
  /** days until the end (negative in the grace days); null when the licence has no end date */
  daysLeft: z.number().int().nullable(),
  seats: z.number().int().min(1).nullable(),
  holder: z.string().max(200),
});
export type LicenseStatus = z.infer<typeof Status>;

/** The shell's JSON, or null when it is missing or not what was expected: a bad value reports nothing rather than lying. */
export function parseLicenseStatus(raw: string | undefined): LicenseStatus | null {
  if (!raw) return null;
  try {
    return Status.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function registerDesktopLicense(app: FastifyInstance, status: LicenseStatus | null): void {
  app.get("/api/desktop/license", async (request) => {
    requireAuth(request);
    return status ?? { state: "none", daysLeft: null, seats: null, holder: "" };
  });
}
