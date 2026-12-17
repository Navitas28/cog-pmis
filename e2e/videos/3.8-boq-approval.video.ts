/**
 * Help video 3.8, "Get the BOQ approved" (docs/video-series.md, section 4), from walkthrough step 10
 * (docs/guides/walkthrough/10-people-and-boq-approval.md), actions 5 to 11. Customer-worded narration; the guide stays
 * tester-worded. Adding people (actions 1 to 4) is video 2.1. Starts from B5 and ends on B6
 * (tools/help-videos/states.ts): the project manager submits, then the director signs in off camera, between two
 * steps, and approves. No phone number, email or sign-in code is ever on screen.
 */
import { expect } from "@playwright/test";
import { chapter, defineVideo, point, scrollRight, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

defineVideo({
  id: "3.8-boq-approval",
  title: "Get the BOQ approved",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B5");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}/boq`);
    await expect(page.getByRole("button", { name: "Submit for approval" })).toBeEnabled();
    await page.mouse.move(1000, 230);
  },

  script: [
    chapter("Submit for approval"),
    step("Approval fixes the money of your contract. Once the BOQ is approved, its items are confirmed. Their quantities and rates then change only through a variation, an approved change."),
    step("Your BOQ is ready: every item has a quantity, a rate and a unit. Click Submit for approval.", async ({ page }) => {
      await page.getByRole("button", { name: "Submit for approval" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    }),
    step("The dialog says how many draft items will wait for a decision, and their value. Until then, they cannot change.", async ({ page }) => {
      await point(page.getByRole("dialog").getByText(/will wait for a decision/));
    }),

    chapter("Who decides"),
    step(
      "Who decides lists the steps of the approval. Here there is one step: any project manager on the project. Your director can add steps, in Company settings, Approvals.",
      async ({ page }) => {
        await point(page.getByRole("dialog").getByText("Who decides", { exact: true }));
      },
      { poster: true },
    ),
    step("Add a note for the approver, such as which revision this is, and click Submit.", async ({ page }) => {
      const note = page.getByRole("dialog").getByLabel("Note for the approver");
      await note.click();
      await note.pressSequentially("Contract BOQ, Rev 2.", { delay: 35 });
      await page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
      await expect(page.getByText(/^Waiting for approval/).first()).toBeVisible();
    }),
    step("The items now read Waiting for approval. They are locked until the decision.", async ({ page }) => {
      await point(page.getByRole("status").getByText(/^Waiting for approval/));
    }),
    step("Nobody approves their own submission, not even a director. Click Open approval.", async ({ page }) => {
      await page.getByRole("link", { name: "Open approval" }).click();
      await expect(page.getByText("Your decision", { exact: true })).toBeVisible();
    }),
    step("Your decision says that someone else must decide, and who it is waiting for.", async ({ page }) => {
      await point(page.getByText(/so someone else must decide it/));
    }),

    chapter("Approve"),
    step("The approver gets a task for it. Here, your director signs in, and opens the same approval page.", async ({ page }) => {
      // The director signs in off camera; the page reloads as theirs.
      await signInOffCamera(page, PEOPLE.director);
      await page.reload();
      await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
    }),
    step("They see the project, who submitted it, the amount and your note.", async ({ page }) => {
      await point(page.getByText("Submitted by", { exact: true }));
    }),
    step("To approve, a comment is optional. To reject, or to ask for changes, a comment is needed, and the items go back to draft.", async ({ page }) => {
      await point(page.getByRole("button", { name: "Ask for changes" }));
    }),
    step("Everything is in order. Click Approve.", async ({ page }) => {
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("Approved by").first()).toBeVisible();
    }),
    step("The step reads Approved, with who decided and when. Every decision is kept.", async ({ page }) => {
      await point(page.getByText("Approved by").first());
    }),

    chapter("Confirmed items"),
    step("Open the BOQ. The Confirmed tile reads 100 percent: all of the BOQ's value is approved.", async ({ page }) => {
      await page.getByRole("link", { name: "BOQ", exact: true }).click();
      await expect(page.getByText("Share of value approved")).toBeVisible();
      await point(page.getByText("Share of value approved"));
    }),
    step("Scroll right, and every item reads Confirmed.", async ({ page }) => {
      await scrollRight(page.locator(".ag-grid-viewport"));
      await point(page.getByRole("gridcell", { name: "Confirmed", exact: true }).nth(2));
    }),
    step("From now on, a change to a confirmed quantity or rate is raised as a variation, and approved the same way."),
  ],
});
