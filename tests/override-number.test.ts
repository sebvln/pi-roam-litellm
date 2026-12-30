import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOverrideNumber } from "../src/override-number.ts";

test("numeric overrides use the chosen decimal separator and never parse grouping", () => {
  assert.equal(parseOverrideNumber("8000", ",", false), 8000);
  assert.equal(parseOverrideNumber("1,25", ",", true), 1.25);
  assert.equal(parseOverrideNumber("1.25", ".", true), 1.25);
  assert.equal(parseOverrideNumber("1,000", ".", true), null);
  assert.equal(parseOverrideNumber("1,25", ".", true), null);
  for (const text of ["8.000", "8,000", "8 000", "8\u202f000", "8'000", "8e3", "8000\n"])
    assert.equal(parseOverrideNumber(text, ",", false), null, text);
  for (const text of ["1.250", "1.234,56", "1.25", "1 234,56", "1,234.56", "1,2,5", ",25", "1,", "１２", "١٢"])
    assert.equal(parseOverrideNumber(text, ",", true), null, text);
});

test("blank clears only its override and invalid values cannot cross the bounds", () => {
  assert.equal(parseOverrideNumber("", ".", false), undefined);
  assert.equal(parseOverrideNumber("", ".", true), undefined);
  assert.equal(parseOverrideNumber("0", ".", false), null);
  assert.equal(parseOverrideNumber("0", ".", true), 0);
  assert.equal(parseOverrideNumber("1000000000", ".", false), 1_000_000_000);
  assert.equal(parseOverrideNumber("1000000001", ".", false), null);
  assert.equal(parseOverrideNumber("1000000.000", ".", true), 1_000_000);
  assert.equal(parseOverrideNumber("1000000.000000000001", ".", true), null);
  assert.equal(parseOverrideNumber("1000001", ".", true), null);
  assert.equal(parseOverrideNumber("0." + "0".repeat(323) + "5", ".", true), Number.MIN_VALUE);
  assert.equal(parseOverrideNumber("0." + "0".repeat(324) + "1", ".", true), null);
  for (const value of [" ", " 1", "1 ", "-1", "+1", "1e-9", "NaN", "Infinity", "0x10", undefined, null, 1])
    assert.equal(parseOverrideNumber(value, ".", true), null, String(value));
});
