import { expect, type Page, test } from "@playwright/test";
import { Client } from "pg";
import { PgBoss } from "pg-boss";
import { login, oneAtATime, pick, watchConsole } from "./helpers";
import { uniqueAddress, waitForEmails } from "./mailbox";

/**
 * Backlog F3b (domain model 17, ADR 0022): comments with mentions, tasks made from them, notifications in the app and
 * by email, and overdue reminders, as people use them.
 * The mentioned person is made for this run with an address of their own, so their Mailpit mailbox holds only this
 * test's email.
 */
const DATABASE_URL = `postgres://pmis:pmis@localhost:5440/${process.env.E2E_DATABASE || "pmis_e2e"}`;

/** A site engineer on the building project, signed in by phone code like everyone else. */
async function newPerson(label: string) {
  const email = uniqueAddress(label);
  const phone = `+9196${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const name = `Mia ${label} ${Math.random().toString(36).slice(2, 6)}`;
  const db = new Client({ connectionString: DATABASE_URL });
  await db.connect();
  try {
    await db.query(
      `with t as (select id from tenants where code = 'navkar'),
            p as (select pr.id from projects pr, t where pr.tenant_id = t.id and pr.code = 'WFR-01'),
            i as (insert into identities (home_tenant_id, email, phone, name) select id, $1, $2, $3 from t returning id, home_tenant_id),
            m as (insert into memberships (tenant_id, identity_id, role) select home_tenant_id, id, 'site_engineer' from i returning id, tenant_id)
       insert into project_members (project_id, membership_id, tenant_id) select p.id, m.id, m.tenant_id from m, p`,
      [email, phone, name],
    );
  } finally {
    await db.end();
  }
  return { email, phone, name };
}

async function loginByPhone(page: Page, phone: string) {
  await page.goto("/login");
  await oneAtATime(`login-${phone}`, async () => {
    await page.getByLabel("Mobile number").fill(phone);
    await page.getByRole("button", { name: "Send code" }).click();
    await page.getByRole("button", { name: "Use code" }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  });
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
}

/**
 * Runs the overdue reminder job now instead of on the hour: queues a run on the stack's own job queue, which the API's
 * worker picks up within a second (ADR 0020).
 */
async function forceReminders() {
  const boss = new PgBoss({ connectionString: DATABASE_URL, schema: "pgboss", supervise: false, schedule: false, migrate: false, max: 1 });
  await boss.start();
  try {
    await boss.send("tasks.reminders", {});
  } finally {
    await boss.stop({ graceful: false, wait: true });
  }
}

const bell = (page: Page) => page.getByRole("button", { name: /^Notifications(: \d+ unread)?$/ });

test("a mention on a BOQ item reaches the person in the app and by email; they make it a task, find it on the task screen and are reminded when it is overdue", async ({ page }) => {
  test.setTimeout(150_000);
  const pmErrors = watchConsole(page);
  const mia = await newPerson("mention");
  const first = mia.name.split(" ")[0];
  const text = `please check the 7-day cube results ${Date.now().toString(36)}`;

  // The project manager mentions Mia on the slab item, from the item's drawer on the BOQ screen.
  await login(page, "pm@navkar.demo");
  await pick(page, "Switch project", "Whitefield Residences");
  const nav = page.getByRole("complementary", { name: "Main navigation" });
  await nav.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByPlaceholder("Search code or description").fill("slab");
  await expect(page.getByText(/^1 of [\d,]+ match$/)).toBeVisible();
  // The match shows under its parent group; only the item has an assignment bar.
  await page.locator('.ag-row [col-id="assigned"] button').first().click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("tab", { name: "Comments" }).click();
  // The seeded thread on this item.
  await expect(drawer.getByRole("listitem", { name: "Comment by Vikram Shetty" }).first()).toBeVisible();
  const box = drawer.getByLabel("Write a comment");
  await box.click();
  await box.pressSequentially(`@${first}`);
  await expect(page.getByRole("listbox", { name: "People to mention" })).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-mention-pick.png" });
  await page.getByRole("option", { name: new RegExp(mia.name) }).click();
  await box.pressSequentially(text);
  await expect(box).toHaveValue(`@${mia.name} ${text}`);
  await drawer.getByRole("button", { name: "Post comment" }).click();
  const posted = drawer.getByRole("listitem", { name: "Comment by Vikram Shetty" }).filter({ hasText: text });
  await expect(posted).toBeVisible();
  await expect(posted.locator("[data-mention]")).toHaveText(`@${mia.name}`);
  await expect(box).toHaveValue("");
  // A second mention, so one stays unread after Mia opens the first from her email.
  await box.pressSequentially(`@${first}`);
  await page.getByRole("option", { name: new RegExp(mia.name) }).click();
  await box.pressSequentially("and the lab sheet too, please");
  await drawer.getByRole("button", { name: "Post comment" }).click();
  await expect(drawer.getByRole("listitem", { name: "Comment by Vikram Shetty" }).filter({ hasText: "and the lab sheet too, please" })).toBeVisible();
  await expect(box).toHaveValue("");
  await page.screenshot({ path: "test-results/collaboration-boq-comments.png" });

  pmErrors();

  // Mia gets both by email. She is signed out; the first email's link asks her to sign in, then opens the record's
  // thread and marks that notification read.
  await page.context().clearCookies();
  const mails = await waitForEmails(mia.email, 2);
  const mail = mails.find((m) => m.text.includes(text))!;
  expect(mail.subject).toBe("Vikram Shetty mentioned you on BOQ item 2.4 RCC M25 slabs and beams");
  const link = /https?:\/\/[^\s"<>]+\/notifications\/[0-9a-f-]{36}/.exec(mail.text)?.[0];
  expect(link, "the email links to the notification").toBeTruthy();
  await page.goto(new URL(link!).pathname);
  await expect(page).toHaveURL(/\/login\?next=/);
  await oneAtATime(`login-${mia.phone}`, async () => {
    await page.getByLabel("Mobile number").fill(mia.phone);
    await page.getByRole("button", { name: "Send code" }).click();
    await page.getByRole("button", { name: "Use code" }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  });
  await expect(page).toHaveURL(/\/boq\?thread=boq_item/);
  // Watched from here: signed out, the browser logs the app's 401 from asking who is signed in.
  const noErrors = watchConsole(page);
  const thread = page.getByRole("dialog");
  await expect(thread.getByRole("heading", { name: "2.4 RCC M25 slabs and beams" })).toBeVisible();
  const mention = thread.getByRole("listitem", { name: "Comment by Vikram Shetty" }).filter({ hasText: text });
  await expect(mention).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-thread-from-email.png" });

  // The bell counts the other mention, still unread; opening it from the bell comes back to the same thread.
  await expect(bell(page)).toHaveAccessibleName("Notifications: 1 unread");
  await thread.getByRole("button", { name: "Close" }).click();
  await expect(page).not.toHaveURL(/thread=/);
  await bell(page).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  const mentioned = "Vikram Shetty mentioned you on BOQ item 2.4 RCC M25 slabs and beams";
  await expect(panel.getByRole("button", { name: `Unread: ${mentioned}` })).toHaveCount(1);
  await expect(panel.getByRole("button", { name: mentioned, exact: true })).toHaveCount(1);
  await page.screenshot({ path: "test-results/collaboration-bell.png" });
  await panel.getByRole("button", { name: `Unread: ${mentioned}` }).click();
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(/\/boq\?thread=boq_item/);
  await expect(mention).toBeVisible();
  await expect(bell(page)).toHaveAccessibleName("Notifications");

  // Mia turns the comment into a task for herself, due yesterday, so it is overdue at once.
  await mention.getByRole("button", { name: "Make task" }).click();
  const modal = page.getByRole("dialog").filter({ hasText: "Make a task" });
  await expect(modal.getByLabel("Title")).toHaveValue(`P${text.slice(1)}`);
  await expect(modal.getByLabel("Assignee")).toBeDisabled();
  await expect(modal.getByLabel("Assignee")).toContainText(`${mia.name} (you)`);
  await page.screenshot({ path: "test-results/collaboration-make-task.png" });
  const title = `Upload cube results ${Date.now().toString(36)}`;
  await modal.getByLabel("Title").fill(title);
  const yesterday = new Date(Date.now() - 86_400_000);
  await modal.getByLabel("Due date").fill(`${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`);
  await modal.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByText(`Task created for ${mia.name}`)).toBeVisible();
  const chip = mention.getByRole("link", { name: "Task from this comment: open" });
  await expect(chip).toContainText(mia.name);

  // The chip opens the task on the task screen.
  await chip.click();
  await expect(page).toHaveURL(/\/tasks\?task=/);
  const taskDrawer = page.getByRole("dialog");
  await expect(taskDrawer.getByRole("heading", { name: title })).toBeVisible();
  await expect(taskDrawer.getByText("Overdue")).toBeVisible();
  await expect(taskDrawer.getByRole("link", { name: "BOQ item 2.4 RCC M25 slabs and beams" })).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-task-drawer.png" });
  await taskDrawer.getByRole("button", { name: "Close" }).click();

  // Her task screen: mine, open, and overdue only.
  const table = page.getByRole("table", { name: "Tasks" });
  const row = table.getByRole("row").filter({ hasText: title });
  await expect(page.getByRole("heading", { name: "My tasks" })).toBeVisible();
  await expect(row).toBeVisible();
  await page.getByRole("button", { name: "Overdue only" }).click();
  await expect(page).toHaveURL(/overdue=true/);
  await expect(row).toBeVisible();
  await expect(row.getByText("Overdue")).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-tasks.png", fullPage: true });

  // The hourly reminder job, run now, reminds Mia of her overdue task.
  await forceReminders();
  const reminder = `Unread: Overdue task: ${title}`;
  await page.goto("/notifications");
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("button", { name: reminder })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/collaboration-inbox.png", fullPage: true });

  // Everything read at once; opening the reminder goes to the task.
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByRole("heading", { name: "All read" })).toBeVisible();
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await page.getByRole("button", { name: `Overdue task: ${title}` }).click();
  await expect(page).toHaveURL(/\/tasks\?task=/);
  await expect(page.getByRole("dialog").getByRole("heading", { name: title })).toBeVisible();

  // The project manager sees everyone's tasks by project, and closes hers.
  await page.context().clearCookies();
  await login(page, "pm@navkar.demo");
  await page.goto("/tasks?scope=all&overdue=true");
  await expect(page.getByRole("heading", { name: "All tasks" })).toBeVisible();
  await expect(row).toBeVisible();
  await expect(row).toContainText(mia.name);
  await pick(page, "Filter by project", "SH-17 Widening, km 0 to 24");
  await expect(row).toHaveCount(0);
  await pick(page, "Filter by project", "Whitefield Residences");
  await expect(row).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-tasks-all.png", fullPage: true });
  await row.getByRole("button", { name: title }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText("Marked done")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(row).toHaveCount(0);
  noErrors();
});

test("a person turns mention emails off for themselves, over the company default", async ({ page }) => {
  const noErrors = watchConsole(page);
  const mia = await newPerson("prefs");
  await loginByPhone(page, mia.phone);
  await bell(page).click();
  await page.getByRole("link", { name: "Email settings" }).click();
  await expect(page.getByRole("heading", { name: "Email settings" })).toBeVisible();
  const mentions = page.getByRole("listitem", { name: "Mentions" });
  await expect(mentions.getByRole("tab", { name: "Company default (email)" })).toHaveAttribute("aria-selected", "true");
  await expect(mentions.getByText("You get an email")).toBeVisible();
  await mentions.getByRole("tab", { name: "No email" }).click();
  await expect(page.getByText("Email settings saved")).toBeVisible();
  await expect(mentions.getByText("In the app only")).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-preferences.png", fullPage: true });
  await page.reload();
  await expect(page.getByRole("listitem", { name: "Mentions" }).getByRole("tab", { name: "No email" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("listitem", { name: "Mentions" }).getByRole("tab", { name: "Company default (email)" }).click();
  await expect(page.getByRole("listitem", { name: "Mentions" }).getByText("You get an email")).toBeVisible();
  noErrors();
});

test("variations and activities have their comment threads too", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "pm@navkar.demo");
  await pick(page, "Switch project", "Whitefield Residences");
  const nav = page.getByRole("complementary", { name: "Main navigation" });

  await nav.getByRole("link", { name: "Schedule", exact: true }).click();
  const comments = page.getByRole("button", { name: /^(Comments|\d+ comments?) on / }).first();
  const label = (await comments.getAttribute("aria-label"))!.replace(/^(Comments|\d+ comments?) on /, "");
  await comments.click();
  await expect(page).toHaveURL(/thread=activity/);
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("heading", { name: new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) })).toBeVisible();
  const note = `Shuttering crew moves here next ${Date.now().toString(36)}`;
  await drawer.getByLabel("Write a comment").fill(note);
  await drawer.getByRole("button", { name: "Post comment" }).click();
  await expect(drawer.getByRole("listitem", { name: "Comment by Vikram Shetty" }).filter({ hasText: note })).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-activity-thread.png" });
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(page).not.toHaveURL(/thread=/);
  // The row shows its count now.
  const counted = page.getByRole("button", { name: new RegExp(`^\\d+ comments? on ${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).first();
  await counted.scrollIntoViewIfNeeded();
  await expect(counted).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-activity-counts.png" });

  await nav.getByRole("link", { name: "Variations", exact: true }).click();
  await page.getByRole("row").nth(1).getByRole("link").first().click();
  const section = page.getByRole("region", { name: "Comments" });
  await section.getByLabel("Write a comment").fill("Customer agreed the revised rate on site.");
  await section.getByRole("button", { name: "Post comment" }).click();
  await expect(section.getByText("Customer agreed the revised rate on site.").first()).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/collaboration-variation.png", fullPage: true });
  noErrors();
});

test("every BOQ row, measurement and running bill opens its comment thread from its own screen", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "pm@navkar.demo");
  await pick(page, "Switch project", "Whitefield Residences");
  const nav = page.getByRole("complementary", { name: "Main navigation" });
  const drawer = page.getByRole("dialog");
  const post = async (note: string) => {
    await drawer.getByLabel("Write a comment").fill(note);
    await drawer.getByRole("button", { name: "Post comment" }).click();
    await expect(drawer.getByRole("listitem", { name: "Comment by Vikram Shetty" }).filter({ hasText: note })).toBeVisible();
  };

  // A parent item: no quantity of its own, no assignment bar, still a thread. Rows show their comment counts.
  await nav.getByRole("link", { name: "BOQ", exact: true }).click();
  await expect(page.getByRole("button", { name: /^\d+ comments on 2.4 RCC M25 slabs and beams$/ })).toBeVisible();
  const masonry = page.getByRole("button", { name: /^(Comments|1 comment) on 4 Masonry$/ });
  await expect(masonry).toHaveAccessibleName("Comments on 4 Masonry");
  await page.screenshot({ path: "test-results/collaboration-boq-row-comments.png" });
  await masonry.click();
  await expect(page).toHaveURL(/thread=boq_item/);
  await expect(drawer.getByRole("heading", { name: "4 Masonry" })).toBeVisible();
  await post(`Block deliveries slip a week ${Date.now().toString(36)}`);
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(page).not.toHaveURL(/thread=/);
  await expect(page.getByRole("button", { name: "1 comment on 4 Masonry" })).toBeVisible();
  await page.screenshot({ path: "test-results/collaboration-boq-row-commented.png" });

  // A running bill, from the bill screen.
  await nav.getByRole("link", { name: "Running bills", exact: true }).click();
  await page.getByRole("row", { name: /Certified/ }).first().getByRole("link").click();
  const billComments = page.getByRole("button", { name: /^Comments( \d+)?$/ });
  await expect(billComments).toHaveAccessibleName("Comments");
  await page.screenshot({ path: "test-results/collaboration-bill-actions.png" });
  await billComments.click();
  await expect(page).toHaveURL(/thread=running_bill/);
  await post("Customer asked for the steel test certificates with this bill.");
  await page.screenshot({ path: "test-results/collaboration-bill-thread.png" });
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(billComments).toHaveAccessibleName("Comments 1");

  // A measurement, from its own screen.
  await nav.getByRole("link", { name: "Measurement book", exact: true }).click();
  await page.getByRole("row").nth(1).getByRole("link").first().click();
  const measurementComments = page.getByRole("button", { name: /^Comments( \d+)?$/ });
  await measurementComments.click();
  await expect(page).toHaveURL(/thread=measurement/);
  await post("Checked against the level sheet.");
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(measurementComments).toHaveAccessibleName(/^Comments \d+$/);
  await page.screenshot({ path: "test-results/collaboration-measurement-actions.png" });
  noErrors();
});
