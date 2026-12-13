import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/commands/parse";

const now = new Date("2026-12-13T06:00:00Z");
const p = (t: string) => parseCommand(t, now);

describe("parseCommand", () => {
  it("train only", () => expect(p("12627")).toEqual({ kind: "status", train: "12627" }));
  it("tolerates spacing and case", () =>
    expect(p("  12627   kpd ")).toEqual({ kind: "status", train: "12627", station: "KPD" }));
  it("strips trailing punctuation", () => expect(p("12627.")).toEqual({ kind: "status", train: "12627" }));
  it("date in current year", () =>
    expect(p("12627 12-12")).toEqual({ kind: "status", train: "12627", date: "2026-12-12" }));
  it("date picks nearest year", () =>
    expect(p("12627 02-01")).toEqual({ kind: "status", train: "12627", date: "2027-01-02" }));
  it("invalid date is help", () => expect(p("12627 31-02")).toEqual({ kind: "help" }));
  it("alert", () => expect(p("Alert 12627 KPD")).toEqual({ kind: "alert", train: "12627", station: "KPD" }));
  it("alert needs station", () => expect(p("alert 12627")).toEqual({ kind: "help" }));
  it("stop", () => expect(p("STOP")).toEqual({ kind: "stop" }));
  it("rejects 4-digit number", () => expect(p("1262")).toEqual({ kind: "help" }));
  it("rejects words", () => expect(p("hello")).toEqual({ kind: "help" }));
  it("rejects empty", () => expect(p("")).toEqual({ kind: "help" }));
  it("strict grammar", () => expect(p("12627 KPD 12-12")).toEqual({ kind: "help" }));
  it("station code too long is help", () => expect(p("12627 ABCDEF")).toEqual({ kind: "help" }));
});
