/**
 * The Action Registry: every capability the product exposes is declared here exactly once, as a typed
 * Action. The web UI, the REST API, the CLI, voice and the assistant all go through the same
 * declarations, so a feature added here is automatically available to a person AND to an agent, with
 * the same validation, permissions and audit trail.
 *
 * An action carries enough metadata for a machine to use it safely: a typed input, a risk class that
 * decides whether a human must confirm it, the roles allowed to run it, and tags the assistant uses to
 * pick which actions to even show the model for a given request.
 */
import type { Role } from "@financer/core";
import type { z } from "zod";

export type RiskClass = "low" | "medium" | "high";
export type ActionSource = "ui" | "api" | "agent" | "voice" | "cli" | "job";

export interface ActionDef {
  /** `noun.verb`, e.g. `transaction.create`. Names are an API: never reuse one for a different meaning. */
  name: string;
  version: 1;
  description: string;
  input: z.ZodTypeAny;
  /** low = reads, medium = changes data reversibly, high = destructive or hard to undo. */
  riskClass: RiskClass;
  roles: readonly Role[];
  skillTags: readonly string[];
  /** How the action reaches its implementation. `{id}` placeholders are filled from the input. */
  http: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string };
}

const ALL: readonly Role[] = ["owner", "admin", "member", "viewer"];
const WRITERS: readonly Role[] = ["owner", "admin", "member"];
const ADMINS: readonly Role[] = ["owner", "admin"];

export const ROLES = { ALL, WRITERS, ADMINS } as const;

export class ActionRegistry {
  private readonly byName = new Map<string, ActionDef>();

  register(def: ActionDef): void {
    if (this.byName.has(def.name)) throw new Error(`duplicate action: ${def.name}`);
    if (!/^[a-z_]+\.[a-z_]+$/.test(def.name)) throw new Error(`bad action name: ${def.name}`);
    // a read must never be declared as anything but low risk, and a write must never be low
    const isRead = def.http.method === "GET";
    if (isRead && def.riskClass !== "low") throw new Error(`${def.name}: reads must be low risk`);
    if (!isRead && def.riskClass === "low") throw new Error(`${def.name}: writes cannot be low risk`);
    this.byName.set(def.name, def);
  }

  get(name: string): ActionDef | undefined {
    return this.byName.get(name);
  }

  /** The actions a given role may use, optionally narrowed by skill tags (smaller lists are safer for models). */
  list(role: Role, tags?: readonly string[]): ActionDef[] {
    return [...this.byName.values()].filter(
      (a) =>
        a.roles.includes(role) && (!tags || tags.length === 0 || a.skillTags.some((t) => tags.includes(t))),
    );
  }
}
