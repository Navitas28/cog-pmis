/**
 * Help video 2.1, "Add your team and give them their projects" (docs/video-series.md, section 4), from walkthrough
 * steps 10 (actions 1 to 4), 03 (action 8) and 17 (actions 5 to 7). The director of the rich sample company adds a site
 * engineer on one project, changes another person's projects, then signs in as the new person (off camera) to show
 * what they see.
 *
 * No phone number is ever readable: the Mobile column, the mobile field and its placeholder, and the sign-in page's
 * field are blurred by a style of the video's own, put on every page it opens. Toasts are hidden: the one after Add
 * user names the new person's number, and the narration never reads a toast.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, type Person, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

/** The person added on camera: invented, on the reserved example.com domain; the number is a placeholder. */
const NEW_PERSON: Person = { name: "Harish Naidu", email: "harish.naidu@example.com", phone: "+919000000145", role: "site_engineer" };

const MASK = [
  "#member-phone, #member-phone::placeholder, #login-phone, #login-phone::placeholder, tr[aria-label] > td:nth-child(2) { color: transparent !important; text-shadow: 0 0 9px rgba(31, 36, 48, 0.75) !important; }",
  "[role='status'] { visibility: hidden !important; }",
].join("\n");

/** Puts the mask on every page the video opens, before anything is drawn. */
async function maskPersonalData(page: Page) {
  // No named functions inside: the page has no copy of the compiler's naming helper.
  await page.addInitScript((css) => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      document.head.append(Object.assign(document.createElement("style"), { textContent: css }));
    });
  }, MASK);
}

defineVideo({
  id: "2.1-add-your-team",
  title: "Add your team and give them their projects",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await maskPersonalData(page);
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await expect(page.getByRole("link", { name: RICH.building.name }).first()).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("The Users page"),
    step("This video is for the company admin, usually the director. You add the people of your team, and choose what each one sees."),
    step("Click Company settings at the bottom of the sidebar, then Users.", async ({ page }) => {
      await page.getByRole("link", { name: "Company settings" }).click();
      await page.getByRole("link", { name: "Users", exact: true }).click();
      await expect(page.getByRole("row", { name: PEOPLE.siteEngineer.name })).toBeVisible();
    }),
    step("Users lists everyone in your company, with their role and their projects.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Users", exact: true }));
    }),
    step("The role decides what a person can do and see. Admin, Project manager and Site engineer come built in.", async ({ page }) => {
      await point(page.getByRole("combobox", { name: `Role of ${PEOPLE.projectManager.name}` }));
    }),
    step("An admin sees every project. Everyone else sees only the projects ticked for them.", async ({ page }) => {
      await point(page.getByRole("row", { name: PEOPLE.director.name }).getByText("All", { exact: true }));
    }),
    step("You can change a person's role here, in the Role column. Nobody can change their own.", async ({ page }) => {
      await point(page.getByRole("combobox", { name: `Role of ${PEOPLE.siteEngineer.name}` }));
    }),

    chapter("Add a person"),
    step("Click Add user. Nobody needs a password: each person signs in with a code sent to their mobile.", async ({ page }) => {
      await page.getByRole("button", { name: "Add user" }).click();
      await expect(page.getByRole("dialog").getByLabel("Name")).toBeFocused();
    }),
    step("Type the person's name, their mobile number and their email. Notifications go to the email.", async ({ page }) => {
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name").pressSequentially(NEW_PERSON.name, { delay: 45 });
      await page.locator("#member-phone").click();
      await page.locator("#member-phone").pressSequentially(NEW_PERSON.phone.replace("+91", ""), { delay: 45 });
      await dialog.getByLabel("Email").click();
      await dialog.getByLabel("Email").pressSequentially(NEW_PERSON.email, { delay: 25 });
    }),
    step("Under Role, choose Site engineer, for someone who reports the work done on site.", async ({ page }) => {
      const role = page.getByRole("dialog").getByLabel("Role");
      await role.hover();
      await role.selectOption({ label: "Site engineer" });
      await point(role);
    }),

    chapter("Choose their projects"),
    step(
      "Under Projects, tick the projects they work on. Here, only Neelvana Residency.",
      async ({ page }) => {
        await page.getByRole("dialog").getByRole("checkbox", { name: new RegExp(RICH.building.name) }).check();
      },
      { poster: true },
    ),
    step("Click Add user. They are in the list now, on one project.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Add user" }).click();
      const row = page.getByRole("row", { name: NEW_PERSON.name });
      await expect(row).toBeVisible();
      await point(row.getByRole("button", { name: /^Projects of / }));
    }),
    step("To change someone's projects later, click the number in the Projects column.", async ({ page }) => {
      await page.getByRole("button", { name: `Projects of ${PEOPLE.qs.name}: 2` }).click();
      await expect(page.getByRole("dialog", { name: `Projects of ${PEOPLE.qs.name}` })).toBeVisible();
    }),
    step("They see only the projects ticked here, and get approval tasks only on those.", async ({ page }) => {
      await point(page.getByText(/^They see only the projects ticked here/));
    }),
    step("Clear the road project, and click Save. The change applies on the next screen they open.", async ({ page }) => {
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("checkbox", { name: new RegExp(RICH.road.code) }).uncheck();
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(page.getByRole("button", { name: `Projects of ${PEOPLE.qs.name}: 1` })).toBeVisible();
    }),
    step("When you start a new project, come back here, and tick it for each person who works on it."),
    step("When someone leaves, click Deactivate. They can no longer sign in, and their records stay.", async ({ page }) => {
      await point(page.getByRole("button", { name: `Deactivate ${NEW_PERSON.name}` }));
    }),

    chapter("What each person sees"),
    step("Now see what your new site engineer sees, when they sign in on their own phone with their own code.", async ({ page }) => {
      await page.getByRole("button", { name: "Log out" }).click();
      await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
      await signInOffCamera(page, NEW_PERSON);
      await page.goto("/");
      await expect(page.getByText("Your projects", { exact: true })).toBeVisible();
    }),
    step("Their Portfolio shows only their project, Neelvana Residency.", async ({ page }) => {
      await scrollTo(page.getByRole("link", { name: RICH.building.name }).last());
      await point(page.getByRole("link", { name: RICH.building.name }).last().getByText(RICH.building.name, { exact: true }));
    }),
    step("By default, a site engineer sees no amounts. So their project menu has no Running bills.", async ({ page }) => {
      await page.getByRole("link", { name: RICH.building.name }).last().click();
      await expect(page.getByRole("link", { name: "Progress", exact: true })).toBeVisible();
      await point(page.getByRole("link", { name: "Item position", exact: true }));
    }),
    step("Company settings are read-only for them, with no Users tab.", async ({ page }) => {
      await page.getByRole("link", { name: "Company settings" }).click();
      await point(page.getByText(/Your role cannot change these\.$/));
    }),
    step("Video 2.2 explains each role, and which amounts it sees."),
  ],
});
