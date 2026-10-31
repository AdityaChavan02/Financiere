/**
 * ISIN (ISO 6166): two letters, nine letters or digits and a check digit. Letters count as two digits (A=10 ... Z=35) and the
 * whole string must pass the Luhn test, so a mistyped character is caught instead of silently making a different security.
 */
export function isValidIsin(isin: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) return false;
  const digits = [...isin].map((ch) => (/[0-9]/.test(ch) ? ch : String(ch.charCodeAt(0) - 55))).join("");
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** The ISIN written in a cell (spaces and case ignored), or "" when it is empty or not a valid ISIN. */
export function readIsin(text: string): string {
  const s = text.replace(/\s+/g, "").toUpperCase();
  return isValidIsin(s) ? s : "";
}
