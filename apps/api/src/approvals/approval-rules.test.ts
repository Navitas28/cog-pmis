import { describe, expect, it } from "vitest";
import { compareAmounts, decisionRefusal, stepsForAmount } from "./approval-rules";

const pm = { name: "Project manager", approver: { kind: "role" as const, role: "project_manager" as const }, minAmount: null };
const director = { name: "Director", approver: { kind: "role" as const, role: "admin" as const }, minAmount: "10000000" };

describe("compareAmounts", () => {
  it("compares decimal amounts exactly, beyond floating point precision", () => {
    expect(compareAmounts("10000000", "10000000.00")).toBe(0);
    expect(compareAmounts("9999999.99", "10000000")).toBe(-1);
    expect(compareAmounts("123456789012345678.01", "123456789012345678")).toBe(1);
    expect(compareAmounts("0.1", "0.10")).toBe(0);
    expect(compareAmounts("-5", "1")).toBe(-1);
    expect(compareAmounts("-5", "-6")).toBe(1);
    expect(compareAmounts("2.5000", "2.5")).toBe(0);
  });
});

describe("stepsForAmount", () => {
  it("keeps a threshold step only when the amount reaches it", () => {
    expect(stepsForAmount([pm, director], "9999999.99").map((s) => s.name)).toEqual(["Project manager"]);
    expect(stepsForAmount([pm, director], "10000000").map((s) => s.name)).toEqual(["Project manager", "Director"]);
  });

  it("skips threshold steps for a record without an amount", () => {
    expect(stepsForAmount([pm, director], null).map((s) => s.name)).toEqual(["Project manager"]);
  });
});

describe("decisionRefusal", () => {
  const step = { approverRole: "project_manager", approverId: null };
  const actor = { identityId: "b", role: "project_manager", projectMember: true };

  it("lets someone with the step's role on the project decide", () => {
    expect(decisionRefusal(step, actor, "a")).toBeNull();
  });

  it("never lets the submitter decide, even with the right role", () => {
    expect(decisionRefusal(step, { ...actor, identityId: "a" }, "a")).toMatch(/You submitted this/);
  });

  it("refuses other roles, and the role outside the project", () => {
    expect(decisionRefusal(step, { ...actor, role: "site_engineer" }, "a")).toMatch(/project manager on this project/);
    expect(decisionRefusal(step, { ...actor, role: "admin" }, "a")).toMatch(/project manager on this project/);
    expect(decisionRefusal(step, { ...actor, projectMember: false }, "a")).toMatch(/project manager on this project/);
  });

  it("lets any admin decide an admin step, project member or not", () => {
    expect(decisionRefusal({ approverRole: "admin", approverId: null }, { identityId: "b", role: "admin", projectMember: false }, "a")).toBeNull();
  });

  it("lets only the named person decide a person step, and only on a project they can open", () => {
    const personStep = { approverRole: null, approverId: "c" };
    expect(decisionRefusal(personStep, { ...actor, identityId: "c" }, "a")).toBeNull();
    expect(decisionRefusal(personStep, actor, "a")).toMatch(/named approver/);
    expect(decisionRefusal(personStep, { ...actor, identityId: "c", projectMember: false }, "a")).toMatch(/not a member of this project/);
    expect(decisionRefusal(personStep, { identityId: "c", role: "admin", projectMember: false }, "a")).toBeNull();
  });
});
