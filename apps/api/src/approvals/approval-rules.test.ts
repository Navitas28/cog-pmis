import { SYSTEM_ROLES } from "@pmis/shared";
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
  it("refuses the maker of a maker-checker record someone else submitted, an admin included", () => {
    const maker = { ids: ["m"], refusal: "You made this" };
    const by = (identityId: string, role: "project_manager" | "admin") => decisionRefusal({ approverRole: "project_manager", approverId: null }, { identityId, access: access(role), projectMember: true }, "a", { module: "boq", maker });
    expect(by("m", "project_manager")).toBe("You made this");
    expect(by("m", "admin")).toBe("You made this");
    expect(by("other", "project_manager")).toBeNull();
  });

  const step = { approverRole: "project_manager", approverId: null };
  const access = (key: "admin" | "project_manager" | "site_engineer") => ({ role: { key, name: null, system: true }, ...SYSTEM_ROLES[key] });
  const actor = { identityId: "b", access: access("project_manager"), projectMember: true };
  const boq = { module: "boq" as const };

  it("lets someone with the step's role on the project decide", () => {
    expect(decisionRefusal(step, actor, "a", boq)).toBeNull();
  });

  it("never lets the submitter decide, even with the right role", () => {
    expect(decisionRefusal(step, { ...actor, identityId: "a" }, "a", boq)).toMatch(/You submitted this/);
  });

  it("refuses other roles, and the role outside the project", () => {
    expect(decisionRefusal(step, { ...actor, access: access("site_engineer") }, "a", boq)).toBe("Only a project manager on this project or an admin can decide this step.");
    expect(decisionRefusal(step, { ...actor, projectMember: false }, "a", boq)).toMatch(/project manager on this project/);
    expect(decisionRefusal({ approverRole: "admin", approverId: null }, actor, "a", boq)).toBe("Only an admin can decide this step.");
  });

  it("lets any admin decide any step, project member or not (ADR 0011, ADR 0019)", () => {
    const admin = { identityId: "b", access: access("admin"), projectMember: false };
    expect(decisionRefusal({ approverRole: "admin", approverId: null }, admin, "a", boq)).toBeNull();
    expect(decisionRefusal(step, admin, "a", { module: "boq", action: "reject" })).toBeNull();
    expect(decisionRefusal({ approverRole: "qs_lead", approverId: null }, admin, "a", boq)).toBeNull();
    expect(decisionRefusal({ approverRole: null, approverId: "c" }, admin, "a", boq)).toBeNull();
  });

  it("never lets an admin decide their own request", () => {
    expect(decisionRefusal(step, { identityId: "a", access: access("admin"), projectMember: true }, "a", boq)).toMatch(/You submitted this/);
  });

  it("lets only the named person (or an admin) decide a person step, and only on a project they can open", () => {
    const personStep = { approverRole: null, approverId: "c" };
    expect(decisionRefusal(personStep, { ...actor, identityId: "c" }, "a", boq)).toBeNull();
    expect(decisionRefusal(personStep, actor, "a", boq)).toBe("Only the named approver or an admin can decide this step.");
    expect(decisionRefusal(personStep, { ...actor, identityId: "c", projectMember: false }, "a", boq)).toMatch(/not a member of this project/);
    expect(decisionRefusal(personStep, { identityId: "c", access: access("admin"), projectMember: false }, "a", boq)).toBeNull();
  });

  it("needs approve on the record's module, for role and person steps alike (ADR 0019)", () => {
    const noApprove = { ...actor.access, permissions: { ...actor.access.permissions, boq: ["view" as const, "reject" as const] } };
    expect(decisionRefusal(step, { ...actor, access: noApprove }, "a", boq)).toMatch(/does not allow approving/);
    expect(decisionRefusal({ approverRole: null, approverId: "b" }, { ...actor, access: noApprove }, "a", boq)).toMatch(/does not allow approving/);
    // The same role still approves variations.
    expect(decisionRefusal(step, { ...actor, access: noApprove }, "a", { module: "variations" })).toBeNull();
  });

  it("needs reject to reject or ask for changes", () => {
    const noReject = { ...actor.access, permissions: { ...actor.access.permissions, boq: ["view" as const, "approve" as const] } };
    expect(decisionRefusal(step, { ...actor, access: noReject }, "a", { module: "boq", action: "approve" })).toBeNull();
    expect(decisionRefusal(step, { ...actor, access: noReject }, "a", { module: "boq", action: "reject" })).toMatch(/does not allow rejecting/);
    expect(decisionRefusal(step, { ...actor, access: noReject }, "a", { module: "boq", action: "request_changes" })).toMatch(/does not allow rejecting/);
  });

  it("names a custom role by its name", () => {
    expect(decisionRefusal({ approverRole: "qs_lead", approverId: null }, actor, "a", { module: "boq", roleName: "QS lead" })).toBe("Only a qs lead on this project or an admin can decide this step.");
  });
});
