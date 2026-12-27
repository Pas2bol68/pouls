import { describe, expect, it } from "vitest";
import { addDays, dayOf, dayStart, overlapSeconds } from "../src/time";
import { DAY0 } from "./helpers";

describe("time", () => {
  it("dayOf / dayStart / addDays are UTC", () => {
    expect(dayOf(DAY0 + 86399)).toBe("2026-12-10");
    expect(dayStart("2026-12-10")).toBe(DAY0);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("splits a session across midnight", () => {
    const start = DAY0 - 30 * 60; // 23:30 on Dec 9
    const end = DAY0 + 45 * 60; // 00:45 on Dec 10
    expect(overlapSeconds(start, end, DAY0 - 86400, DAY0)).toBe(30 * 60);
    expect(overlapSeconds(start, end, DAY0, DAY0 + 86400)).toBe(45 * 60);
  });
});
