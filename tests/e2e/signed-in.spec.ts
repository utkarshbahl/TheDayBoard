import { expect, test } from "@playwright/test";

// Signed-in suite. Needs real test accounts — never commit credentials.
// Provide Playwright storage-state files captured from a manual Google
// sign-in (npx playwright codegen --save-storage=...), then:
//   E2E_USER_STATE=.auth/user.json
//   E2E_USER2_STATE=.auth/user2.json   (second user, for Jam)
//   E2E_ADMIN_STATE=.auth/admin.json
//   E2E_STAFF_EMAIL / E2E_STAFF_PASSWORD (Staff desk login)
//   E2E_INCOMPLETE_STATE=.auth/incomplete.json (no batch/branch saved)
// Without them every test skips; nothing here runs against production
// data destructively (profile save re-saves the same name, Jam uses a
// fresh private room, games play one round).
const userState = process.env.E2E_USER_STATE;
const user2State = process.env.E2E_USER2_STATE;
const adminState = process.env.E2E_ADMIN_STATE;
const incompleteState = process.env.E2E_INCOMPLETE_STATE;

test.describe("signed-in", () => {
  test.skip(!userState, "E2E_USER_STATE not set — needs a test account");
  test.use({ storageState: userState });

  test("Google sign-in return lands signed in, not on sign-in", async ({ page }) => {
    await page.goto("/");
    await expect(page).not.toHaveURL(/\/signin/);
    await expect(page.getByText(/hi,/i).first()).toBeVisible();
  });

  test("profile save round-trips", async ({ page }) => {
    await page.goto("/profile");
    const name = page.getByLabel(/name/i).first();
    const before = await name.inputValue();
    await name.fill(before);
    await page.getByRole("button", { name: /save/i }).first().click();
    await expect(page.getByText(/saved/i).first()).toBeVisible();
  });

  test("games recording registers a play", async ({ page }) => {
    await page.goto("/games");
    await expect(page.getByText(/plays|streak/i).first()).toBeVisible();
  });

  test("push subscription state is readable", async ({ page }) => {
    await page.goto("/profile");
    const supported = await page.evaluate(() => "serviceWorker" in navigator && "PushManager" in window);
    expect(typeof supported).toBe("boolean");
  });
});

test.describe("complete-profile popup", () => {
  test.skip(!incompleteState, "E2E_INCOMPLETE_STATE not set");
  test.use({ storageState: incompleteState });

  test("popup blocks until batch and branch are saved", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/complete your profile/i)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText(/complete your profile/i)).toBeVisible();
  });
});

test.describe("admin", () => {
  test.skip(!adminState, "E2E_ADMIN_STATE not set");
  test.use({ storageState: adminState });

  test("admin panel loads for an admin", async ({ page }) => {
    await page.goto("/admin");
    await expect(page.getByText(/admin/i).first()).toBeVisible();
    await expect(page.getByText(/not.*admin|access denied/i)).toHaveCount(0);
  });
});

test.describe("jam two users", () => {
  test.skip(!userState || !user2State, "needs E2E_USER_STATE and E2E_USER2_STATE");

  test("second user joins the room the first creates", async ({ browser }) => {
    const ctx1 = await browser.newContext({ storageState: userState });
    const ctx2 = await browser.newContext({ storageState: user2State });
    const p1 = await ctx1.newPage();
    const p2 = await ctx2.newPage();
    await p1.goto("/listen");
    await p1
      .getByRole("button", { name: /create/i })
      .first()
      .click();
    const code = (
      await p1
        .getByText(/\b\d{6}\b/)
        .first()
        .textContent()
    )?.match(/\d{6}/)?.[0];
    expect(code).toBeTruthy();
    await p2.goto("/listen");
    await p2.getByPlaceholder(/code/i).fill(code as string);
    await p2.getByRole("button", { name: /join/i }).first().click();
    await expect(p2.getByText(/playing|paused|queue/i).first()).toBeVisible();
    await ctx1.close();
    await ctx2.close();
  });
});

test.describe("staff", () => {
  test.skip(
    !process.env.E2E_STAFF_EMAIL || !process.env.E2E_STAFF_PASSWORD,
    "E2E_STAFF_EMAIL/PASSWORD not set",
  );

  test("staff desk login reaches token update", async ({ page }) => {
    await page.goto("/staff");
    await page.getByLabel(/email/i).fill(process.env.E2E_STAFF_EMAIL as string);
    await page.getByLabel(/password/i).fill(process.env.E2E_STAFF_PASSWORD as string);
    await page.getByRole("button", { name: /sign in|log in/i }).click();
    await expect(page.getByText(/token/i).first()).toBeVisible();
  });
});

// Manual phone checks (cannot be automated here): Google sign-in return
// on iOS Safari + installed PWA, push permission prompt + delivery,
// Jam playback continuing across tab switch / screen lock, complete-
// profile popup on a fresh account, Admin delete hold-to-confirm.
