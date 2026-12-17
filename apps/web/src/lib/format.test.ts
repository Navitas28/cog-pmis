import { describe, expect, it } from "vitest";
import { formatBytes } from "./format";

describe("formatBytes", () => {
  it("gives a small file in kilobytes, never as 0 MB", () => {
    expect(formatBytes(21_400)).toBe("21 KB");
    expect(formatBytes(200)).toBe("1 KB");
  });

  it("gives a file of a megabyte or more in megabytes, to one decimal", () => {
    expect(formatBytes(1024 * 1024)).toBe("1 MB");
    expect(formatBytes(2.46 * 1024 * 1024)).toBe("2.5 MB");
  });
});
