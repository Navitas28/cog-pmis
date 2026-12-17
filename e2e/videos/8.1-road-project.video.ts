/**
 * Help video 8.1, "Create a road project and split it into stretches" (docs/video-series.md, section 4), from
 * walkthrough step 16 (docs/guides/walkthrough/16-road-project.md), actions 1 to 4. Customer-worded narration; the
 * guide stays tester-worded. The road is invented: "Hosakere Bypass" for an invented employer
 * (tools/help-videos/states-import.ts, ROAD). Ends on R1, the start of video 8.2.
 */
import { expect, type Locator } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createCompany, PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { ROAD } from "../../tools/help-videos/states-import";

/** Types into a field the way a person does, a key at a time, replacing what is there. */
async function type(field: Locator, text: string) {
  await field.click();
  await field.fill("");
  await field.pressSequentially(text, { delay: 55 });
}

defineVideo({
  id: "8.1-road-project",
  title: "Create a road project and split it into stretches",

  async setup(page) {
    await fixClock(page);
    createCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Chainage in one minute"),
    step("A road is planned along its length, not as towers and floors. Every place on it has a chainage: its distance from the start of the road."),
    step("Chainage is written in kilometres and metres. 3+850 is 3 kilometres and 850 metres from the start."),

    chapter("Create the road"),
    step("On the Portfolio, click New project, and choose Road.", async ({ page }) => {
      await page.getByRole("button", { name: "New project" }).click();
      await page.getByRole("button", { name: /^Road/ }).click();
      await expect(page.getByText("2. Details")).toBeVisible();
    }),
    step("Keep Start empty. Type the road's name, and a short code of your own. The code is used in reports and exports, so keep it short.", async ({ page }) => {
      await type(page.getByLabel("Project name"), ROAD.name);
      await type(page.getByLabel("Project code"), ROAD.code);
    }),
    step("Next, the employer, which is what road contracts call the customer. Choose Add new employer, and type the name.", async ({ page }) => {
      const employer = page.getByRole("combobox", { name: "Employer", exact: true });
      await employer.hover();
      await employer.selectOption({ label: "+ Add new employer" });
      await type(page.getByLabel("New employer name"), ROAD.customer);
    }),
    step(
      "Add the city, and the length of the road: 10 kilometres. It makes the road's first package, from 0+000 to 10+000.",
      async ({ page }) => {
        await type(page.getByLabel("City"), ROAD.city);
        await type(page.getByLabel("Length (km)"), String(ROAD.lengthKm));
      },
      { poster: true },
    ),
    step("Click Create project.", async ({ page }) => {
      await page.getByRole("button", { name: "Create project" }).click();
      await expect(page.getByRole("heading", { name: "Locations", exact: true })).toBeVisible();
      await expect(page.getByText("0+000 to 10+000").first()).toBeVisible();
    }),
    step("The project opens on Locations. Package 1 covers the whole road, and the chainage map draws it to scale.", async ({ page }) => {
      await point(page.getByRole("group", { name: "Package 1", exact: true }).getByText("0+000 to 10+000"));
      await point(page.getByText("Chainage map", { exact: true }));
    }),

    chapter("Split by length"),
    step("Split the package into the stretches you will report on. Point at Package 1, and click the scissors, Split by length.", async ({ page }) => {
      const pkg = page.getByRole("group", { name: "Package 1", exact: true });
      await pkg.hover();
      await pkg.getByRole("button", { name: "Split by length" }).click();
      await expect(page.getByLabel(/Length of each/)).toBeVisible();
    }),
    step("Type 2.5 kilometres for each stretch, and click Split.", async ({ page }) => {
      await type(page.getByLabel(/Length of each/), "2.5");
      await page.getByRole("button", { name: "Split", exact: true }).click();
      await expect(page.getByText("7+500 to 10+000", { exact: true }).first()).toBeVisible();
    }),
    step("You get four stretches, from 0+000 to 2+500 up to 10+000, each with its own code. The chainage map shows them in a row.", async ({ page }) => {
      await point(page.getByText("P1-ST1", { exact: true }).first());
    }),

    chapter("Add a culvert"),
    step("Structures, such as a culvert or a bridge, sit at one chainage. Point at Package 1 again, and click Add inside.", async ({ page }) => {
      const pkg = page.getByRole("group", { name: "Package 1", exact: true });
      await pkg.hover();
      await pkg.getByRole("button", { name: "Add inside" }).click();
      await expect(page.getByLabel("Type")).toBeVisible();
    }),
    step("Choose Structure as the type. Name it Box culvert, and type its chainage, 3+850, the same way it is written on your drawings.", async ({ page }) => {
      const kind = page.getByLabel("Type");
      await kind.hover();
      await kind.selectOption({ label: "Structure" });
      await type(page.getByLabel("Name", { exact: true }), "Box culvert");
      await type(page.getByLabel("At chainage"), "3+850");
    }),
    step("Click Add. The culvert sits at 3+850, and shows as a diamond on the Structures line of the chainage map.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
      const culvert = page.getByRole("group", { name: "Box culvert", exact: true });
      await expect(culvert.getByText("at 3+850", { exact: true })).toBeVisible();
      await point(culvert.getByText("at 3+850", { exact: true }));
    }),
    step("Your road is laid out. Next, import its BOQ and spread each layer over the stretches, in video 8.2."),
  ],
});
