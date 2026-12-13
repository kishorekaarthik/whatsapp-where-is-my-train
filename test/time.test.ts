import { describe, expect, it } from "vitest";
import { addDays, istDate, istDayLabel, istTime } from "../src/time";

describe("time", () => {
  it("istDate rolls over at IST midnight", () => {
    expect(istDate(new Date("2026-12-12T18:29:00Z"))).toBe("2026-12-12");
    expect(istDate(new Date("2026-12-12T18:30:00Z"))).toBe("2026-12-13");
  });
  it("istTime formats 24h IST", () => {
    expect(istTime(Date.parse("2026-12-13T01:47:00Z"))).toBe("07:17");
    expect(istTime(Date.parse("2026-12-12T18:15:00Z"))).toBe("23:45");
  });
  it("istDayLabel", () => {
    expect(istDayLabel("2026-12-12")).toBe("12 Dec");
    expect(istDayLabel("2027-01-02")).toBe("2 Jan");
  });
  it("addDays crosses year", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
