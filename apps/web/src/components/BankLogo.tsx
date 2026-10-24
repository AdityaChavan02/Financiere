import { bankLogo } from "@/lib/banks";
import { cn } from "@/lib/utils";

/** The bank's mark in front of its name. Decorative: the name next to it already says which bank. */
export function BankLogo({ name, className }: { name: string; className?: string }) {
  const src = bankLogo(name);
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={20}
      height={20}
      loading="lazy"
      decoding="async"
      className={cn("size-5 shrink-0 object-contain", className)}
    />
  );
}
