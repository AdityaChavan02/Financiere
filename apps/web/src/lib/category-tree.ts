import { CATEGORY_CATALOGUE } from "@financer/core";
import type { Category } from "./types";

export interface CategoryNode extends Category {
  depth: number;
  /** "Transport & fuel > Fuel > Petrol" */
  path: string;
  /** words that should also find it: its path and what the built-in catalogue knows it as */
  words: string[];
  children: CategoryNode[];
}

const WORDS = new Map(CATEGORY_CATALOGUE.map((n) => [n.key, n.words]));

/** The household's categories as a tree, depth first, parents before children, siblings by name. */
export function buildTree(categories: Category[]): {
  roots: CategoryNode[];
  flat: CategoryNode[];
  byId: Map<string, CategoryNode>;
} {
  const nodes = new Map<string, CategoryNode>();
  for (const c of categories)
    nodes.set(c.id, {
      ...c,
      depth: 0,
      path: c.name,
      words: WORDS.get(c.systemKey ?? "") ?? [],
      children: [],
    });
  const roots: CategoryNode[] = [];
  for (const n of nodes.values()) {
    const p = n.parentId ? nodes.get(n.parentId) : undefined;
    if (p) p.children.push(n);
    else roots.push(n);
  }
  const byName = (a: CategoryNode, b: CategoryNode) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  const kindOrder = { income: 0, expense: 1, transfer: 2 } as const;
  roots.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || byName(a, b));
  const flat: CategoryNode[] = [];
  const walk = (n: CategoryNode, depth: number, prefix: string) => {
    n.depth = depth;
    n.path = prefix ? `${prefix} > ${n.name}` : n.name;
    flat.push(n);
    n.children.sort(byName);
    for (const c of n.children) walk(c, depth + 1, n.path);
  };
  for (const r of roots) walk(r, 0, "");
  return { roots, flat, byId: nodes };
}

/** Every id at or below a category: choosing "Food & dining" in a filter should include Swiggy orders under it. */
export function descendantIds(node: CategoryNode): string[] {
  return [node.id, ...node.children.flatMap(descendantIds)];
}
