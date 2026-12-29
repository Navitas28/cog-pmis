import { expect, test } from "@playwright/test";
import { login, newProject, uniqueCode, watchConsole } from "./helpers";

/** Two packages that both start at 0+000 used to be drawn on one line, so the longer one hid the other. */
test("road: packages that use the same chainage are each drawn on the chainage map", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  await login(page);
  await newProject(page, "Road", code, `E2E Chainage Map ${code}`);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const url = `/api/v1/projects/${projectId}/locations`;
  const [first] = (await (await page.request.get(url)).json()) as { id: string }[];
  expect((await page.request.delete(`${url}/${first!.id}`)).ok()).toBe(true);
  for (const [name, stretches] of [["North bypass", 7], ["South bypass", 16]] as const) {
    const add = async (data: object) => {
      const r = await page.request.post(url, { data });
      expect(r.ok(), await r.text()).toBe(true);
      return ((await r.json()) as { id: string }).id;
    };
    const parentId = await add({ nodeType: "package", name, code: name, fromChainage: 0, toChainage: stretches * 500 });
    for (let i = 0; i < stretches; i++) await add({ parentId, nodeType: "stretch", name: `Stretch ${i + 1}`, code: `${name[0]}${i + 1}`, fromChainage: i * 500, toChainage: (i + 1) * 500 });
  }
  await page.reload();
  const north = page.getByRole("group", { name: "North bypass on the chainage map" });
  const south = page.getByRole("group", { name: "South bypass on the chainage map" });
  await expect(north.getByTitle("North bypass (0+000 to 3+500)")).toBeVisible();
  await expect(north.getByText("0+000 to 3+500", { exact: true })).toBeVisible();
  await expect(south.getByText("0+000 to 8+000", { exact: true })).toBeVisible();
  await expect(north.getByTitle(/^Stretch/)).toHaveCount(7);
  await expect(south.getByTitle(/^Stretch/)).toHaveCount(16);
  // Below each other, on the same scale.
  const [a, b] = [(await north.getByTitle(/^North bypass/).boundingBox())!, (await south.getByTitle(/^South bypass/).boundingBox())!];
  expect(a.y + a.height).toBeLessThan(b.y);
  expect(a.x).toBeCloseTo(b.x, 0);
  expect(a.width / b.width).toBeCloseTo(3.5 / 8, 1);
  noErrors();
});
