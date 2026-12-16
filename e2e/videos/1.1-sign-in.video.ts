/**
 * Help video 1.1, "Sign in with your phone and find your way around" (docs/video-series.md, section 4), from
 * walkthrough steps 00 (actions 4 to 9), 01 and 03. The project manager of the rich sample company signs in on camera
 * with the real phone flow, on the production build (no "Demo users:" row).
 *
 * No phone number or code is ever readable: the recorder blurs the two fields with a style of its own, and the stack's
 * development SMS provider returns the code to the recorder, which takes it out of the answer the page sees, so the
 * on-screen code box of development never shows. The narration says only "the code from your SMS".
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH } from "../../tools/help-videos/sample-company";

/** The code the stack sent, kept from the page. */
let code = "";

/**
 * Blurs the number and code typed in their fields, and the number in "We sent a 6-digit code to ...": readable digits
 * never reach a frame. The empty fields keep their sample placeholder.
 */
const MASK = [
  "#login-phone:not(:placeholder-shown), input[autocomplete='one-time-code']:not(:placeholder-shown), h1 ~ p span.font-medium",
  "{ color: transparent !important; text-shadow: 0 0 9px rgba(31, 36, 48, 0.75) !important; }",
].join(" ");

/** The signed-in person's name shows as "You", as in every video: in the sign-in answer and in every later check. */
const asYou = (page: Page, url: string) =>
  page.route(url, async (route) => {
    const res = await route.fetch();
    const me = (await res.json()) as { identity?: { name?: string } };
    if (me.identity) me.identity.name = "You";
    await route.fulfill({ response: res, json: me });
  });

async function hideCodes(page: Page) {
  await page.route("**/api/v1/auth/otp/request", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { devCode?: string };
    code = body.devCode ?? "";
    delete body.devCode;
    await route.fulfill({ response: res, json: body });
  });
  await asYou(page, "**/api/v1/auth/otp/verify");
  await asYou(page, "**/api/v1/auth/me");
}

defineVideo({
  id: "1.1-sign-in",
  title: "Sign in with your phone and find your way around",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await hideCodes(page);
    await page.goto("/login");
    await page.addStyleTag({ content: MASK });
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await page.mouse.move(683, 600);
  },

  script: [
    chapter("Sign in with a code"),
    step("Cognecto PMIS works in your web browser, on a computer, a tablet or a phone. You sign in with your mobile number. There is no password to remember."),
    step("Your company admin adds you as a user first. If your company has no account yet, contact the Cognecto team at info@cognecto.com.", async ({ page }) => {
      await point(page.getByText("Need an account?", { exact: true }));
    }),
    step("Check the country, and type your mobile number.", async ({ page }) => {
      await page.locator("#login-phone").click();
      await page.locator("#login-phone").pressSequentially(PEOPLE.projectManager.phone.replace("+91", ""), { delay: 90 });
    }),
    step("Click Send code.", async ({ page }) => {
      await page.getByRole("button", { name: "Send code" }).click();
      await expect(page.getByText("Sign-in code", { exact: true })).toBeVisible();
    }),
    step("A six digit code comes to your phone by SMS. Type the code from your SMS here.", async ({ page }) => {
      const field = page.locator("input[autocomplete='one-time-code']");
      expect(code, "the stack sent a code").toMatch(/^\d{6}$/);
      await field.pressSequentially(code, { delay: 140 });
    },
    // The poster, for the thumbnail: the sign-in form with the code typed, blurred.
    { poster: true }),
    step("Click Sign in, and Cognecto PMIS opens.", async ({ page }) => {
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
      // The map's tiles in, so the first look at the Portfolio is whole.
      await page.waitForLoadState("networkidle");
      await page.mouse.move(683, 420);
    }),

    chapter("The sidebar"),
    step("You are in. The first page is the Portfolio, with the projects you work on.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Portfolio", exact: true }));
    }),
    step("The sidebar on the left takes you everywhere. Tasks lists the work given to you, and the tasks you gave others.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Tasks", exact: true }));
    }),
    step("The bell at the top right shows your notifications, such as a mention or a new task.", async ({ page }) => {
      await point(page.getByRole("button", { name: /notifications/i }).first());
    }),

    chapter("Pick a project"),
    step("To work on a project, pick it under Project in the sidebar.", async ({ page }) => {
      await page.getByRole("combobox", { name: "Switch project" }).click();
    }),
    step(`You see only the projects you are given. Pick ${RICH.building.name}.`, async ({ page }) => {
      await page.getByRole("option", { name: new RegExp(RICH.building.name) }).click();
      await expect(page.getByRole("link", { name: "BOQ", exact: true })).toBeVisible();
    }),

    chapter("The project menu"),
    step("The project opens on its Overview, and the sidebar now shows the project menu.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Overview", exact: true }));
    }),
    step("Locations, the BOQ, the schedule, progress, measurements and bills: each has its page here.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Locations", exact: true }));
      await point(page.getByRole("link", { name: "BOQ", exact: true }));
      await point(page.getByRole("link", { name: "Schedule", exact: true }));
    }),
    step("Click BOQ, the bill of quantities, to open it.", async ({ page }) => {
      await page.getByRole("link", { name: "BOQ", exact: true }).click();
      await expect(page.getByRole("gridcell").first()).toBeVisible();
    }),
    step("You see only the pages and amounts your role allows. A site engineer, for example, sees no rates."),
    step("Need more room? Fold the sidebar away with this button.", async ({ page }) => {
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
    }),
    step("The menu stays as icons. Open the sidebar again the same way.", async ({ page }) => {
      await page.getByRole("button", { name: "Expand sidebar" }).first().click();
    }),

    chapter("Sign out"),
    // A line without pointing first: the chapter's lower third covers the foot of the sidebar for a few seconds.
    step("When you finish, sign out, above all on a computer that others use too."),
    step("Your name and role are at the bottom of the sidebar.", async ({ page }) => {
      await point(page.getByRole("button", { name: "Log out" }).locator("..").getByText("Project manager", { exact: true }));
    }),
    step("Click Log out, and you are signed out at once.", async ({ page }) => {
      await page.getByRole("button", { name: "Log out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    }),
    step("You are back on the sign-in page, ready for the next time."),
  ],
});
