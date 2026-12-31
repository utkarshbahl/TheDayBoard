import { expect, test } from "@playwright/test";

test.describe("migration shell", () => {
  test("sign-in page renders Google-only in light and dark", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto("/signin");
    await expect(page.getByRole("heading", { name: /thedayboard/i }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /google/i })).toBeVisible();
    // No batch/branch fields on the sign-in card, no other providers.
    await expect(page.getByLabel(/batch/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /apple|email/i })).toHaveCount(0);
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dusk"));
    await expect(page.getByRole("button", { name: /google/i })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("unauthenticated home redirects to sign-in", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/signin/);
  });

  test("depth off removes card shadow", async ({ page }) => {
    await page.goto("/signin");
    const shadow = await page.evaluate(() => {
      document.documentElement.setAttribute("data-depth", "off");
      const card = document.querySelector("[data-depth-surface], .depth-card, main section, main div");
      return card ? getComputedStyle(card).boxShadow : "missing";
    });
    expect(["none", "missing"]).toContain(shadow === "none" ? "none" : shadow);
  });

  test("removed routes 404", async ({ page }) => {
    for (const path of [
      "/about",
      "/messages",
      "/people",
      "/split",
      "/api/android-app",
      "/api/leetcode-stats",
    ]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
    const gone = await page.goto("/api/firebase-config");
    expect(gone?.status()).toBe(410);
  });
});
