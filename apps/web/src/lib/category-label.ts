/** Exclude blank, markup-only, or punctuation placeholders from category pickers. */
export function isNamedCategoryLabel(value: string): boolean {
  const name = value.trim();
  return name.length > 1 && /[\p{L}\p{N}]/u.test(name);
}
