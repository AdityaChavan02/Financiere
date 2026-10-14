import type { Queryable } from "./db.js";

interface SeedCategory {
  name: string;
  kind: "income" | "expense" | "transfer";
  color: string;
  icon: string;
}

/**
 * Starter categories for an Indian household. Names and icons are plain; users rename/add freely.
 * Colours are mid-tone so they keep ≥3:1 contrast against both the light and dark surfaces.
 */
export const DEFAULT_CATEGORIES: readonly SeedCategory[] = [
  { name: "Salary", kind: "income", color: "#16a34a", icon: "briefcase" },
  { name: "Business income", kind: "income", color: "#15803d", icon: "store" },
  { name: "Interest & dividends", kind: "income", color: "#0d9488", icon: "percent" },
  { name: "Other income", kind: "income", color: "#65a30d", icon: "plus-circle" },
  { name: "Groceries", kind: "expense", color: "#ea580c", icon: "shopping-basket" },
  { name: "Food & dining", kind: "expense", color: "#f97316", icon: "utensils" },
  { name: "Rent & housing", kind: "expense", color: "#7c3aed", icon: "home" },
  { name: "Utilities & bills", kind: "expense", color: "#2563eb", icon: "zap" },
  { name: "Transport & fuel", kind: "expense", color: "#0891b2", icon: "car" },
  { name: "Health", kind: "expense", color: "#dc2626", icon: "heart-pulse" },
  { name: "Education", kind: "expense", color: "#9333ea", icon: "graduation-cap" },
  { name: "Shopping", kind: "expense", color: "#db2777", icon: "shopping-bag" },
  { name: "Entertainment", kind: "expense", color: "#c026d3", icon: "clapperboard" },
  { name: "Travel", kind: "expense", color: "#0284c7", icon: "plane" },
  { name: "Insurance", kind: "expense", color: "#475569", icon: "shield" },
  { name: "Loan EMI", kind: "expense", color: "#b45309", icon: "landmark" },
  { name: "Taxes", kind: "expense", color: "#57534e", icon: "receipt" },
  { name: "Investments", kind: "expense", color: "#4f46e5", icon: "trending-up" },
  { name: "Gifts & donations", kind: "expense", color: "#e11d48", icon: "gift" },
  { name: "Personal care", kind: "expense", color: "#a21caf", icon: "sparkles" },
  { name: "Subscriptions", kind: "expense", color: "#0f766e", icon: "repeat" },
  { name: "Fees & charges", kind: "expense", color: "#78716c", icon: "badge-percent" },
  { name: "Cash withdrawal", kind: "expense", color: "#a16207", icon: "banknote" },
  { name: "Transfer", kind: "transfer", color: "#64748b", icon: "arrow-left-right" },
];

export async function seedDefaultCategories(db: Queryable, householdId: string): Promise<void> {
  const values: string[] = [];
  const params: unknown[] = [householdId];
  for (const c of DEFAULT_CATEGORIES) {
    params.push(c.name, c.kind, c.color, c.icon);
    const n = params.length;
    values.push(`($1, $${n - 3}, $${n - 2}, $${n - 1}, $${n})`);
  }
  await db.query(
    `INSERT INTO categories (household_id, name, kind, color, icon) VALUES ${values.join(",")}
     ON CONFLICT (household_id, name) DO NOTHING`,
    params,
  );
}
