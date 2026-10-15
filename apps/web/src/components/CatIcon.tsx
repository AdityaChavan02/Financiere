import { categoryIcon } from "@/lib/category-icons";

/** A category's icon by its stored name, drawn at the size of its container. */
export function CatIcon({ icon, className = "size-3.5" }: { icon: string; className?: string }) {
  const I = categoryIcon(icon);
  return <I className={className} aria-hidden="true" />;
}
