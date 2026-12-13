import { describe, expect, it } from "vitest";
import { nextAlertThreshold } from "../src/alerts/threshold";

describe("nextAlertThreshold", () => {
  it("below first step", () => expect(nextAlertThreshold(25, 0, 30)).toBeNull());
  it("crosses first step", () => expect(nextAlertThreshold(31, 0, 30)).toBe(30));
  it("exactly on a step", () => expect(nextAlertThreshold(30, 0, 30)).toBe(30));
  it("no new step", () => expect(nextAlertThreshold(45, 30, 30)).toBeNull());
  it("skips 60, one message at 90", () => expect(nextAlertThreshold(95, 30, 30)).toBe(90));
  it("recovering", () => expect(nextAlertThreshold(20, 30, 30)).toBeNull());
});
