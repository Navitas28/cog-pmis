import { describe, expect, it } from "vitest";
import { convertFailedWords, converterDownTitle, countsInWords, retryLine } from "./words";

const L = (key: string, form?: "one" | "many" | "short") => {
  const words: Record<string, [string, string]> = { boq_group: ["BOQ group", "BOQ groups"], boq_item: ["BOQ item", "BOQ items"], sub_item: ["Sub-item", "Sub-items"] };
  return words[key]![form === "one" ? 0 : 1];
};

describe("countsInWords", () => {
  it("names each kind with its count, in the singular for one, joined with 'and'", () => {
    expect(countsInWords([["boq_group", 1], ["boq_item", 3], ["sub_item", 2]], L)).toBe("1 BOQ group, 3 BOQ items and 2 sub-items");
  });

  it("leaves out the kinds there are none of", () => {
    expect(countsInWords([["boq_group", 2], ["boq_item", 3], ["sub_item", 0]], L)).toBe("2 BOQ groups and 3 BOQ items");
    expect(countsInWords([["boq_group", 0], ["boq_item", 1], ["sub_item", 0]], L)).toBe("1 BOQ item");
  });

  it("says none of the last kind when every count is zero", () => {
    expect(countsInWords([["boq_group", 0], ["boq_item", 0]], L)).toBe("0 BOQ items");
  });
});

describe("retryLine", () => {
  const now = Date.parse("2026-12-14T10:00:00Z");
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();

  it("counts down the seconds to the next attempt, with its number of all", () => {
    expect(retryLine({ attempt: 2, attempts: 4, at: at(27) }, now)).toBe("Trying again in 27 seconds (attempt 2 of 4).");
    expect(retryLine({ attempt: 4, attempts: 4, at: at(0.4) }, now)).toBe("Trying again in 1 second (attempt 4 of 4).");
  });

  it("gives minutes for a long wait", () => {
    expect(retryLine({ attempt: 3, attempts: 4, at: at(150) }, now)).toBe("Trying again in 3 minutes (attempt 3 of 4).");
  });

  it("says it is trying now once the time has come or the attempt runs", () => {
    expect(retryLine({ attempt: 2, attempts: 4, at: at(-3) }, now)).toBe("Trying again now (attempt 2 of 4).");
    expect(retryLine({ attempt: 2, attempts: 4, at: null }, now)).toBe("Trying again now (attempt 2 of 4).");
  });
});

describe("convertFailedWords", () => {
  const programme = (key: string, form?: "one" | "many" | "short") => (key === "schedule" ? (form === "many" ? "Programmes" : "Programme") : L(key, form));

  it("says the converter is not running when it could not be reached, in the company's word for a schedule", () => {
    expect(convertFailedWords("converter_unavailable", "Schedule conversion is unavailable; upload MS Project XML.", programme)).toEqual({
      title: "The programme converter is not running",
      body: "MS Project .mpp and .mpx and Primavera files need it. Upload MS Project XML, or try again later.",
    });
    expect(converterDownTitle(programme)).toBe("The programme converter is not running");
  });

  it("keeps the file's own problem for a file that could not be read", () => {
    expect(convertFailedWords("unreadable", "The file could not be read: not an MPP file.", programme)).toEqual({ title: "The file could not be read", body: "The file could not be read: not an MPP file." });
    expect(convertFailedWords(null, null, programme)).toEqual({ title: "The file could not be read", body: "Check that it is an MS Project or Primavera P6 file." });
  });
});
