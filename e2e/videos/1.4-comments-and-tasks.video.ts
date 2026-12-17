/**
 * Help video 1.4, "Comments, mentions and tasks - work together on a record" (docs/video-series.md, section 4), from
 * walkthrough step 15 (actions 1 to 5 and 7 to 10). The project manager of the rich sample company comments on a BOQ
 * item, mentions the site engineer and makes a task of the comment; then the site engineer, signed in off camera on
 * the same page, finds both under the bell, closes the task and sets which notifications reach them by email.
 * No email client is shown, and the due date is left a week ahead (no overdue trick).
 *
 * The sign-in page passes on screen between the two people: its mobile field's placeholder is a phone number, so the
 * field is blurred by a style of the video's own.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

const ITEM = "2.3 RCC M30 columns and shear walls";
const MASK = "#login-phone, #login-phone::placeholder { color: transparent !important; text-shadow: 0 0 9px rgba(31, 36, 48, 0.75) !important; }";

/** Puts the mask on every page the video opens, before anything is drawn. */
async function maskPhoneNumbers(page: Page) {
  // No named functions inside: the page has no copy of the compiler's naming helper.
  await page.addInitScript((css) => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      document.head.append(Object.assign(document.createElement("style"), { textContent: css }));
    });
  }, MASK);
}

const bell = (page: Page) => page.getByRole("button", { name: /^Notifications/ });

defineVideo({
  id: "1.4-comments-and-tasks",
  title: "Comments, mentions and tasks - work together on a record",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await maskPhoneNumbers(page);
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).first().click();
    await page.getByRole("link", { name: "BOQ", exact: true }).click();
    await expect(page.getByRole("button", { name: `Comments on ${ITEM}` })).toBeVisible();
    // Away from the grid, whose cells show a tooltip under the pointer.
    await page.mouse.move(600, 265);
  },

  script: [
    chapter("Comment on a BOQ item"),
    step("This video is for everyone on a project. You comment on a record, mention a person, and turn the comment into a task."),
    step("Comments sit on the record they are about, so the talk stays with the work. Here, you are in the BOQ, the bill of quantities.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "BOQ", exact: true }));
    }),
    step("Each item has a speech bubble in its last column. Click it on the concrete columns item.", async ({ page }) => {
      await page.getByRole("button", { name: `Comments on ${ITEM}` }).click();
      await expect(page.getByText(/^No comments yet/)).toBeVisible();
    }),
    step("The item's comments open beside it. This item has none yet.", async ({ page }) => {
      await point(page.getByText(/^No comments yet/));
    }),

    chapter("Mention a person"),
    step("To bring someone in, type the at sign and the first letters of their name.", async ({ page }) => {
      const box = page.getByRole("textbox", { name: "Write a comment" });
      await box.click();
      await box.pressSequentially("@San", { delay: 140 });
      await expect(page.getByRole("listbox", { name: "People to mention" })).toBeVisible();
    }),
    step("Only people on this project who can open the item are offered. Pick the site engineer.", async ({ page }) => {
      await page.getByRole("option", { name: new RegExp(PEOPLE.siteEngineer.name) }).click();
    }),
    step("Then write your request.", async ({ page }) => {
      await page.getByRole("textbox", { name: "Write a comment" }).pressSequentially("please check the shuttering of the Floor 3 columns before the pour.", { delay: 15 });
    }),
    step("Click Post comment. The site engineer is told in the app, and by email.", async ({ page }) => {
      await page.getByRole("button", { name: "Post comment" }).click();
      await expect(page.getByRole("button", { name: "Make task" })).toBeVisible();
    }),

    chapter("Make a task"),
    step("A request needs someone to act on it, by a date. Under the comment, click Make task.", async ({ page }) => {
      await page.getByRole("button", { name: "Make task" }).click();
      await expect(page.getByRole("dialog", { name: "Make a task" })).toBeVisible();
    }),
    step("The task takes the person you mentioned as its assignee, and a due date a week ahead.", async ({ page }) => {
      const dialog = page.getByRole("dialog", { name: "Make a task" });
      await point(dialog.getByLabel("Assignee"));
      await point(dialog.getByLabel("Due date"));
    }),
    step("Its title comes from the comment. Shorten it, so it reads well in a list.", async ({ page }) => {
      const title = page.getByRole("dialog", { name: "Make a task" }).getByLabel("Title");
      await title.click();
      await title.fill("");
      await title.pressSequentially("Check the Floor 3 column shuttering", { delay: 45 });
    }),
    step(
      "Click Create task. The comment now shows the open task, and who it is for.",
      async ({ page }) => {
        await page.getByRole("button", { name: "Create task" }).click();
        const chip = page.getByRole("link", { name: /from this comment: open/ });
        await expect(chip).toBeVisible();
        await point(chip);
      },
      // The poster, for the thumbnail: the comment with its mention and its task.
      { poster: true },
    ),

    chapter("The bell"),
    step("Now see the site engineer's side, when they sign in.", async ({ page }) => {
      await page.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: "Log out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
      await signInOffCamera(page, PEOPLE.siteEngineer);
      await page.goto("/");
      await expect(bell(page)).toHaveAccessibleName(/unread/);
      await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
    }),
    step("The bell at the top shows how many notifications are unread. Click it.", async ({ page }) => {
      await bell(page).click();
      await expect(page.getByRole("button", { name: /mentioned you on BOQ item 2\.3/ })).toBeVisible();
    }),
    step("The mention and the task are both here. Click the mention.", async ({ page }) => {
      await page.getByRole("button", { name: /mentioned you on BOQ item 2\.3/ }).click();
      await expect(page.getByRole("link", { name: /from this comment: open/ })).toBeVisible();
    }),
    step("The BOQ opens at the item, with the comment and its task.", async ({ page }) => {
      await point(page.getByRole("link", { name: /from this comment: open/ }));
    }),

    chapter("Your tasks"),
    step("Click the task to open it. It links back to the item it is about.", async ({ page }) => {
      await page.getByRole("link", { name: /from this comment: open/ }).click();
      await expect(page.getByRole("button", { name: "Mark done" })).toBeVisible();
      await point(page.getByRole("dialog").getByRole("link", { name: /RCC M30 columns and shear walls/ }));
    }),
    step("When the work is done, click Mark done. The person who gave the task sees it closed.", async ({ page }) => {
      await page.getByRole("button", { name: "Mark done" }).click();
      await expect(page.getByRole("button", { name: "Mark done" })).toBeHidden();
    }),
    step("Tasks in the sidebar lists every task given to you, from comments, approvals and the monthly review.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
      await point(page.getByRole("heading", { name: "My tasks", exact: true }));
    }),
    step("Filter them by Mine or All, Open or Done, overdue only, or by project.", async ({ page }) => {
      await point(page.getByRole("group", { name: "Filters" }).getByText("Overdue only"));
    }),

    chapter("Email settings"),
    step("Notifications always show in the app. You choose which ones also come by email. Open the bell, and click Email settings.", async ({ page }) => {
      await bell(page).click();
      await page.getByRole("link", { name: "Email settings" }).click();
      await expect(page.getByRole("heading", { name: "Email settings", exact: true })).toBeVisible();
    }),
    step("For mentions, tasks and overdue reminders, keep the company default, or choose for yourself.", async ({ page }) => {
      await point(page.getByRole("listitem", { name: "Mentions" }).getByText("Company default (email)"));
    }),
    step("Click No email, and mentions reach you only in the app.", async ({ page }) => {
      const mentions = page.getByRole("listitem", { name: "Mentions" });
      await mentions.getByText("No email", { exact: true }).click();
      await expect(mentions.getByText("In the app only")).toBeVisible();
      await point(mentions.getByText("In the app only"));
    }),
    step("Every notification still shows on the bell, so you never miss one.", async ({ page }) => {
      await point(bell(page));
    }),
  ],
});
