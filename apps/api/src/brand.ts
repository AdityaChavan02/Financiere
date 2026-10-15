/** The product name as a safe file-name stem ("Financiere" -> "financiere"), so exports carry the product's name. */
export function fileStem(productName: string): string {
  const s = productName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "export";
}
