/**
 * Help video 2.4, "Company defaults, home screens and parties" (docs/video-series.md, section 4), from walkthrough
 * step 01 and the demo script, sections 1 and 5. The director changes one General default and adds a holiday to the
 * working calendar on camera, moves a Portfolio widget, and reads the Parties list (read-only: a party's own page is
 * for project setup).
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

/** One setting of the General section, found by its label. */
const setting = (page: Page, label: string) => page.getByRole("group", { name: label, exact: true });
const useDefault = (page: Page, label: string) => setting(page, label).getByRole("checkbox", { name: /^Use the built-in default/ });
const settingsTab = (page: Page, name: string) => page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name, exact: true });

defineVideo({
  id: "2.4-company-defaults",
  title: "Company defaults, home screens and parties",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await expect(page.getByRole("link", { name: RICH.building.name })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("General defaults"),
    step("This video is for the company admin, usually the director. Company settings hold the defaults every project follows."),
    step("Click Company settings in the sidebar. The General section opens first.", async ({ page }) => {
      await page.getByRole("link", { name: "Company settings" }).click();
      await expect(setting(page, "Period")).toBeVisible();
    }),
    step("Each setting shows Built-in default until you change it. A project can still set its own value.", async ({ page }) => {
      await point(setting(page, "Confidence threshold").getByText("Built-in default", { exact: true }));
    }),
    step("Period sets how often progress is reviewed against targets. It is monthly by default.", async ({ page }) => {
      await scrollTo(setting(page, "Period"));
      await point(setting(page, "Period").getByRole("tab", { name: "Monthly" }));
    }),
    step("Delayed sets when a project shows as delayed: 5 percentage points behind plan, by default.", async ({ page }) => {
      await scrollTo(setting(page, "Delayed"));
      await point(setting(page, "Delayed").getByRole("heading", { name: "Delayed" }));
    }),
    step("To change it, clear Use the built-in default, and type your own value. Here, 3 points.", async ({ page }) => {
      await useDefault(page, "Delayed").uncheck();
      const value = setting(page, "Delayed").getByRole("spinbutton");
      await value.fill("");
      await value.pressSequentially("3", { delay: 80 });
      await expect(setting(page, "Delayed").getByText("Set here", { exact: true })).toBeVisible();
    }),
    step("Click Save settings. Every project without its own value now follows it.", async ({ page }) => {
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
    }),

    chapter("Working calendar and holidays"),
    step("The working calendar decides which days the schedule counts. The default is a six-day week.", async ({ page }) => {
      await scrollTo(setting(page, "Calendar"));
      await point(setting(page, "Calendar").getByRole("combobox", { name: "Calendar" }));
    }),
    step("A project can choose another calendar in its own settings."),
    step("Below, each calendar has its working days and holidays. Sunday is a day off.", async ({ page }) => {
      await scrollTo(setting(page, "Calendars").getByText("Holidays", { exact: true }));
      await point(setting(page, "Calendars").getByRole("button", { name: "Sun" }));
    }),
    step("To add a holiday, clear Use the built-in default, then click Add a holiday.", async ({ page }) => {
      await useDefault(page, "Calendars").uncheck();
      await page.getByRole("button", { name: "Add a holiday" }).click();
      await expect(page.getByLabel("Holiday 4 name")).toBeVisible();
    }),
    step(
      "Pick the date, and name it. Tick Every year when it falls on the same day each year.",
      async ({ page }) => {
        await page.getByLabel("Holiday 4 date").fill("2026-11-01");
        await page.getByLabel("Holiday 4 name").pressSequentially("Kannada Rajyotsava", { delay: 40 });
        await page.getByLabel("Holiday 4 name").locator("xpath=..").getByRole("checkbox", { name: "Every year" }).check();
        // Off the checkbox, so the poster has no click ripple.
        await point(page.getByLabel("Holiday 4 name"));
      },
      // The poster, for the thumbnail: the calendar with its new holiday, every field filled.
      { poster: true },
    ),
    step("Click Save settings. Schedules and forecasts never put work on a holiday.", async ({ page }) => {
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
    }),

    chapter("Home screens"),
    step("Home screens decides what the Portfolio and each project Overview show, for everyone in your company.", async ({ page }) => {
      await settingsTab(page, "Home screens").click();
      await expect(page.getByRole("list", { name: "Portfolio widgets" })).toBeVisible();
      await point(page.getByRole("heading", { name: "Portfolio", exact: true }));
    }),
    step("Each widget has its place, a Shown tick, and arrows to move it.", async ({ page }) => {
      await point(page.getByRole("listitem", { name: "Summary" }).getByText("Shown", { exact: true }));
    }),
    step("A lock means the widget shows only to roles that see those amounts.", async ({ page }) => {
      await point(page.getByRole("listitem", { name: "Cash flow vs budget" }).getByText("Needs contract money", { exact: true }));
    }),
    step("To move My tasks higher, click its up arrow, then click Save layout.", async ({ page }) => {
      await page.getByRole("button", { name: "Move My tasks up" }).first().click();
      await page.getByRole("button", { name: "Move My tasks up" }).first().click();
      await scrollTo(page.getByRole("button", { name: "Save layout" }));
      await page.getByRole("button", { name: "Save layout" }).click();
      await expect(page.getByRole("button", { name: "Use the default" })).toBeVisible();
    }),
    step("Below, Project overview sets each project's home page in the same way.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Project overview", exact: true }));
    }),

    chapter("Parties"),
    step("Parties lists the organisations you work with: customers, vendors, subcontractors and consultants.", async ({ page }) => {
      await settingsTab(page, "Parties").click();
      await expect(page.getByRole("cell", { name: RICH.vendor })).toBeVisible();
      await point(page.getByRole("heading", { name: "Parties", exact: true }));
    }),
    step("Every project shares this one list, and a party can hold several roles.", async ({ page }) => {
      await point(page.getByRole("cell", { name: RICH.vendor }).locator("xpath=..").getByText("Vendor", { exact: true }));
    }),
    step("Click Customers to see only your customers. A customer is added when you create a project for it.", async ({ page }) => {
      await page.getByRole("tab", { name: "Customers", exact: true }).click();
      await expect(page.getByRole("cell", { name: RICH.vendor })).toBeHidden();
      await point(page.getByRole("cell", { name: RICH.building.customer }));
    }),
    step("To bring in a long list at once, use Import Excel.", async ({ page }) => {
      await point(page.getByRole("button", { name: "Import Excel" }));
    }),
  ],
});
