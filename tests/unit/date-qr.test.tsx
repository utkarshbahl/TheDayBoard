import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { QrCode } from "@/components/jam/qr-code";
import {
  formatIstClock,
  formatIstIsoDayMonthYear,
  formatIstLongDate,
  formatIstNumericDate,
  formatUtcMonthLong,
  todayInIndia,
} from "@/lib/data/date-format";

describe("central date formatters", () => {
  it("preserves IST outputs regardless of device timezone", () => {
    const instant = new Date("2026-12-31T18:30:00.000Z"); // 2027-01-01 00:00 IST
    expect(todayInIndia(instant)).toBe("2027-01-01");
    expect(formatIstNumericDate(instant)).toBe("01/01/2027");
    expect(formatIstClock(instant)).toContain("1 Jan");
    expect(formatIstClock(instant)).toContain("IST");
    expect(formatIstIsoDayMonthYear("2026-12-31")).toBe("31 Dec 2026");
    expect(formatUtcMonthLong(new Date(Date.UTC(2026, 11, 1)))).toBe("December");
    expect(formatIstLongDate({ year: 2026, month: 12, date: 31 })).toBe("31 December 2026");
  });
});

describe("library QR code", () => {
  it("renders a labelled SVG locally", () => {
    const { container } = render(<QrCode value="https://example.com/join/123456" label="Join room 123456" />);
    expect(screen.getByRole("img", { name: "Join room 123456" })).toBeTruthy();
    expect(container.querySelector("svg path")).toBeTruthy();
  });
});
