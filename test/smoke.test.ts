import { describe, expect, it } from "vitest";

describe("smoke", () => {
  it("runs inside the workers pool", () => {
    expect(1 + 1).toBe(2);
  });
});
