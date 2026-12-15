import { describe, expect, it } from "vitest";
import { makeMe } from "@/test/render";
import { landingAfterSignIn } from "./LoginPage";

describe("landingAfterSignIn", () => {
  it("goes to the portfolio without a next path", () => {
    expect(landingAfterSignIn(undefined, makeMe({ test: false }))).toBe("/");
  });

  it("follows a next path outside Help for anyone", () => {
    expect(landingAfterSignIn("/tasks?open=1", makeMe({ test: false }))).toBe("/tasks?open=1");
  });

  it("drops a Help path for a company that is not a test company (ADR 0028)", () => {
    const me = makeMe({ test: false });
    expect(landingAfterSignIn("/help", me)).toBe("/");
    expect(landingAfterSignIn("/help/05-boq-import#step", me)).toBe("/");
    expect(landingAfterSignIn("/help?q=boq", me)).toBe("/");
  });

  it("keeps a Help path for a test company", () => {
    expect(landingAfterSignIn("/help/team", makeMe({ test: true }))).toBe("/help/team");
  });

  it("does not take a path that only starts with the word help", () => {
    expect(landingAfterSignIn("/helpdesk", makeMe({ test: false }))).toBe("/helpdesk");
  });
});
