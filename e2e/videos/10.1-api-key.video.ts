/**
 * Help video 10.1, "Connect a camera AI system with an API key" (docs/video-series.md, section 4), from walkthrough
 * step 09, actions 1 to 3 and 11. Start state F0: the sample company with only its director and project manager. The
 * director creates a key, copies it, sees its Last used change once the system calls, and revokes it in the same take.
 *
 * The key is never on screen (section 8): the key field is blurred from the first frame it shows, and the key is
 * revoked before the video ends. The page clock is not fixed, so "Last used" reads the real time since the call.
 */
import { expect, request } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createCompany, PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";

const NAME = "Photon camera AI";

/** The new key, kept off camera to call the API with it the way the other system would. */
let key = "";

/** Blurs the field that shows a new key, before it is ever painted. */
const BLUR_KEY = () => {
  const style = document.createElement("style");
  style.textContent = 'input[readonly].font-mono, input[readonly][value^="pmis_"] { filter: blur(6px); }';
  // Into the head once it exists: a node added to the document before the parser has made the head is dropped.
  addEventListener("DOMContentLoaded", () => document.head.append(style));
};

defineVideo({
  id: "10.1-api-key",
  title: "Connect a camera AI system with an API key",

  async setup(page) {
    createCompany();
    await page.addInitScript(BLUR_KEY);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    page.on("response", async (res) => {
      if (res.request().method() === "POST" && res.url().endsWith("/api/v1/api-keys") && res.ok()) key = ((await res.json()) as { key: string }).key;
    });
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("What a key is for"),
    step("Other systems, such as Photon, Cognecto's camera AI, can send data to your company through the public API. Each system needs its own API key."),
    step("This video is for the company admin, usually the director. Click Company settings, at the bottom of the menu.", async ({ page }) => {
      await page.getByRole("link", { name: "Company settings" }).click();
      await expect(page.getByRole("link", { name: "Integrations", exact: true })).toBeVisible();
    }),
    step("Then click the Integrations tab.", async ({ page }) => {
      await page.getByRole("link", { name: "Integrations", exact: true }).click();
      await expect(page.getByText("No API keys yet", { exact: true })).toBeVisible();
    }),
    step("Each key lets one system act for your company. Only a fingerprint of the key is kept, so a lost key can never be shown again.", async ({ page }) => {
      await point(page.getByText(/^Each key lets one system act/));
    }),

    chapter("Create a key"),
    step("Click Create API key.", async ({ page }) => {
      await page.getByRole("button", { name: "Create API key" }).click();
      await expect(page.getByRole("dialog", { name: "Create API key" })).toBeVisible();
    }),
    step("Name the system that will use it, such as the camera AI of one site, so you know later which key to revoke.", async ({ page }) => {
      await page.getByRole("dialog").getByLabel("Name").pressSequentially(NAME, { delay: 60 });
    }),
    step("Click Create key. The key is made at once, and shown in a new window.", async ({ page }) => {
      await page.getByRole("button", { name: "Create key" }).click();
      await expect(page.getByRole("dialog", { name: `API key for ${NAME}` })).toBeVisible();
      expect(key, "the new key was read off camera").toMatch(/^pmis_/);
    }),

    chapter("Copy it once"),
    step(
      "Copy the key now: it is shown only once. Click Copy, and paste it into the settings of the other system.",
      async ({ page }) => {
        await page.getByRole("button", { name: "Copy key" }).click();
        await expect(page.getByRole("button", { name: "Copy key" })).toContainText("Copied");
      },
      { poster: true },
    ),
    step("The system sends the key with every call, as the note under it says. Then click Done.", async ({ page }) => {
      await point(page.getByText(/^Send it as Authorization/));
      await page.getByRole("button", { name: "Done" }).click();
      await expect(page.getByRole("row", { name: NAME })).toBeVisible();
    }),
    step("The list shows the key's name and only its first letters, with the day it was created.", async ({ page }) => {
      await point(page.getByRole("row", { name: NAME }).getByRole("cell").first());
    }),
    step("Last used says Never until the system first calls. Once it does, you see when it last called.", async ({ page }) => {
      // The other system's first call, off camera, with the key as it would send it.
      const api = await request.newContext({ baseURL: new URL(page.url()).origin });
      try {
        // Any call with a valid key records its use, whatever the call may do; a revoked or wrong key gets 401.
        const res = await api.get("/api/v1/projects", { headers: { Authorization: `Bearer ${key}` } });
        expect(res.status(), "the key is recognised").not.toBe(401);
      } finally {
        await api.dispose();
      }
      await page.reload();
      await expect(page.getByRole("row", { name: NAME })).not.toContainText("Never");
      await point(page.getByRole("row", { name: NAME }).getByRole("cell").nth(3));
    }),

    chapter("Revoke"),
    step("When a system is replaced, or a key may have leaked, revoke it. Click Revoke.", async ({ page }) => {
      await page.getByRole("row", { name: NAME }).getByRole("button", { name: "Revoke" }).click();
      await expect(page.getByRole("dialog", { name: `Revoke ${NAME}?` })).toBeVisible();
    }),
    step("A system using this key stops working at once, and the key cannot be turned back on. Click Revoke key.", async ({ page }) => {
      await page.getByRole("button", { name: "Revoke key" }).click();
      await expect(page.getByRole("row", { name: NAME })).toContainText("Revoked");
    }),
    step("The key stays in the list, marked Revoked, with its date. To connect the system again, create a new key.", async ({ page }) => {
      await point(page.getByRole("row", { name: NAME }).getByText(/^Revoked/));
    }),
  ],
});
