import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseScheduleDocument } from "@pmis/shared";
import { describe, expect, it } from "vitest";

/**
 * The ScheduleDocument fixtures were written by the real schedule converter (services/schedule-converter), so API tests
 * run without Java. They must keep the S1 contract, reference checks included; regenerate them with the converter when
 * the contract changes (see the converter's README).
 */
const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf8")) as unknown;

describe("converter fixtures", () => {
  it("project-from-mpp.json is the MS Project sample: 166 activities, 126 links, 3 calendars and a baseline", () => {
    const doc = parseScheduleDocument(fixture("project-from-mpp.json"));
    expect(doc.source.format).toBe("mpp");
    const [project] = doc.projects;
    expect(project.name).toBe("MPP as per BoQ");
    expect(project.activities).toHaveLength(166);
    expect(project.relationships).toHaveLength(126);
    expect(project.calendars).toHaveLength(3);
    expect(project.baselines.map((b) => b.index)).toEqual([0]);
  });

  it("p6-sample.json keeps Activity IDs, activity codes, UDFs and SS lags", () => {
    const doc = parseScheduleDocument(fixture("p6-sample.json"));
    expect(doc.source.format).toBe("xer");
    const [project] = doc.projects;
    expect(project.code).toBe("TWR-01");
    expect(project.activities.map((a) => a.activityId)).toContain("A1010");
    expect(project.activityCodes.map((c) => c.name)).toEqual(expect.arrayContaining(["Tower", "Floor"]));
    expect(project.udfDefinitions.map((u) => u.name)).toEqual(expect.arrayContaining(["BoQ Item", "Planned Quantity"]));
    expect(project.relationships.some((r) => r.type === "SS" && r.lagHours === 16)).toBe(true);
  });
});
