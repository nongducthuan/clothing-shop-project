import { describe, expect, it } from "vitest";
import { mapVoucherToForm } from "./useVoucherManager";

describe("mapVoucherToForm", () => {
  it("preserves zero discount caps and exhausted usage limits when editing", () => {
    const form = mapVoucherToForm({
      id: 7,
      code: "SAVE",
      discount_percent: 10,
      max_discount_amount: 0,
      usage_limit: 0,
    });

    expect(form.max_discount_amount).toBe("0");
    expect(form.usage_limit).toBe("0");
  });

  it("leaves nullable limits blank", () => {
    const form = mapVoucherToForm({
      id: 8,
      code: "OPEN",
      discount_percent: 10,
      max_discount_amount: null,
      usage_limit: null,
    });

    expect(form.max_discount_amount).toBe("");
    expect(form.usage_limit).toBe("");
  });
});
