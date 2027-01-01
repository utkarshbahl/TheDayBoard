import { describe, expect, it } from "vitest";
import { parseStoredJson } from "@/lib/data/json";

describe("parseStoredJson", () => {
  it("parses valid stored JSON", () => {
    expect(parseStoredJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseStoredJson("[1,2]")).toEqual([1, 2]);
  });

  it("returns null instead of throwing on corrupt or empty values", () => {
    expect(parseStoredJson("{not json")).toBeNull();
    expect(parseStoredJson("")).toBeNull();
    expect(parseStoredJson(null)).toBeNull();
    expect(parseStoredJson(undefined)).toBeNull();
  });
});
