import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { forwardRef, useEffect, useState } from "react";
import { fmt, minorToInputText, parseAmountText } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Input } from "./ui/form";

/**
 * A money amount. Sign is conveyed three ways (true minus sign, colour, and an arrow icon with a
 * screen-reader word), never by colour alone.
 */
export function MoneyText({
  minor,
  currency,
  tone = "auto",
  showIcon = false,
  noSign = false,
  className,
}: {
  minor: string | bigint;
  currency: string;
  /**
   * "auto": money in is green, money out is ordinary ink. Spending is not bad news, and red on every expense teaches
   * the eye to ignore red. "alert": money out in red, for the one amount that is actually wrong (overdrawn, over
   * budget). "plain": no colour.
   */
  tone?: "auto" | "plain" | "alert";
  showIcon?: boolean;
  /**
   * Show the size of the amount only: no minus sign and no arrow. Direction is carried by colour
   * and by a hidden "Money out" / "Money in" for screen readers.
   */
  noSign?: boolean;
  className?: string;
}) {
  const v = BigInt(minor);
  const neg = v < 0n;
  if (noSign) {
    const colour =
      tone === "plain" || v === 0n ? "" : neg ? (tone === "alert" ? "text-danger" : "") : "text-money-in";
    return (
      <span className={cn("tnum whitespace-nowrap font-semibold", colour, className)}>
        {v !== 0n ? <span className="sr-only">{neg ? "Money out: " : "Money in: "}</span> : null}
        {fmt(neg ? -v : v, currency)}
      </span>
    );
  }
  const colour =
    tone === "plain" || v === 0n ? "" : neg ? (tone === "alert" ? "text-danger" : "") : "text-success";
  return (
    <span className={cn("tnum whitespace-nowrap font-medium", colour, className)}>
      {showIcon && v !== 0n ? (
        neg ? (
          <ArrowDownRight className="mr-0.5 inline size-3.5 align-[-2px]" aria-hidden="true" />
        ) : (
          <ArrowUpRight className="mr-0.5 inline size-3.5 align-[-2px]" aria-hidden="true" />
        )
      ) : null}
      {showIcon && v !== 0n ? <span className="sr-only">{neg ? "Out: " : "In: "}</span> : null}
      {fmt(v, currency)}
    </span>
  );
}

/**
 * Amount entry. The user types a plain positive number ("1,250.50"); the direction (money out / in)
 * is chosen separately, so nobody has to type a minus sign. Reports the value as minor units
 * (bigint) or null when the text is not a clear amount. Blur normalises the text to the currency's
 * precision so the user sees exactly what will be stored.
 */
export const MoneyInput = forwardRef<
  HTMLInputElement,
  {
    id?: string;
    valueMinor: bigint | null;
    currency: string;
    onChange: (minor: bigint | null) => void;
    "aria-describedby"?: string | undefined;
    "aria-invalid"?: boolean | undefined;
    placeholder?: string;
  }
>(function MoneyInput({ valueMinor, currency, onChange, placeholder = "0.00", ...rest }, ref) {
  const [text, setText] = useState(valueMinor === null ? "" : minorToInputText(valueMinor, currency));
  useEffect(() => {
    // external reset (form reset / editing another record)
    setText((cur) => {
      const parsed = cur === "" ? null : parseAmountText(cur, currency);
      if ((parsed ?? null) === valueMinor) return cur;
      return valueMinor === null ? "" : minorToInputText(valueMinor, currency);
    });
  }, [valueMinor, currency]);

  return (
    <div className="relative">
      <span
        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
        aria-hidden="true"
      >
        {currencySymbol(currency)}
      </span>
      <Input
        ref={ref}
        inputMode="decimal"
        autoComplete="off"
        className="tnum pl-8"
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value.trim() === "" ? null : parseAmountText(e.target.value, currency));
        }}
        onBlur={() => {
          const parsed = text.trim() === "" ? null : parseAmountText(text, currency);
          if (parsed !== null) setText(minorToInputText(parsed, currency));
        }}
        {...rest}
      />
    </div>
  );
});

export function currencySymbol(currency: string): string {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 })
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value ?? currency
  );
}
