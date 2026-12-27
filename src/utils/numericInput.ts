/** Accept incomplete, editable numeric strings without stripping characters. */
export function isNumericDraft(value: string, decimal = false, allowNegative = true): boolean {
  const pattern = decimal
    ? (allowNegative ? /^-?\d*(?:\.\d*)?$/ : /^\d*(?:\.\d*)?$/)
    : (allowNegative ? /^-?\d*$/ : /^\d*$/);
  return pattern.test(value);
}
