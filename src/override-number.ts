export const tokenOverrideLimits = { min: 1, max: 1_000_000_000 };
export const priceOverrideLimits = { min: 0, max: 1_000_000 };

/** Blank follows the proxy. Reject invalid text instead of coercing or clearing it. */
export function parseOverrideNumber(
  text: unknown,
  decimal: string,
  price: boolean,
): number | undefined | null {
  if (text === "") return undefined;
  if (typeof text !== "string") return null;

  // Accept ungrouped digits, with at most one decimal separator in the selected
  // format for prices. Convert only after checking the exact text the user typed.
  const parts = price && decimal ? text.split(decimal) : [text];
  if (parts.length > 2 || parts.some((part) => !part || /[^0-9]/.test(part)))
    return null;
  const value = Number(parts.join("."));
  const { min, max } = price ? priceOverrideLimits : tokenOverrideLimits;
  if (!Number.isFinite(value) || value < min || value > max) return null;
  // Check boundaries even when the number would round onto one of them.
  if (value === 0 && /[1-9]/.test(text)) return null;
  if (value === max && Number(parts[0]) === max && /[1-9]/.test(parts[1] ?? ""))
    return null;
  return value;
}
