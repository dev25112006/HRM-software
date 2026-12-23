const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

test('system settings opens its overview and email navigation preserves its route', async ({ page }) => {
  const credentials = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), '../../.staging-demo-credentials.json'), 'utf8'));
  const admin = credentials.accounts['professional.admin@peoplepilot.local'];
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(admin.email);
  await page.locator('input[type="password"]').fill(admin.password);
  await page.getByRole('button', { name: /login/i }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole('tab', { name: 'System Settings' }).click();
  await expect(page.getByRole('heading', { name: 'System Settings', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('link', { name: /Email Settings/ })).toBeVisible();

  await page.getByRole('link', { name: /Email Settings/ }).click();
  await expect(page).toHaveURL(/\/settings\/email$/);
  await expect(page.getByRole('heading', { name: 'Email management' })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\/settings\/email$/);
  await expect(page.getByRole('heading', { name: 'Email management' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/settings\/email$/);

  const emailNav = page.getByRole('link', { name: 'Email Settings' });
  await expect(emailNav).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).not.toHaveAttribute('aria-current', 'page');
});

test('existing settings URLs render their requested section without redirecting to email', async ({ page }) => {
  const credentials = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), '../../.staging-demo-credentials.json'), 'utf8'));
  const admin = credentials.accounts['professional.admin@peoplepilot.local'];
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(admin.email);
  await page.locator('input[type="password"]').fill(admin.password);
  await page.getByRole('button', { name: /login/i }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });
  const routes = [
    ['/settings/roles', 'Roles and permissions'],
    ['/settings/locations', 'Locations'],
    ['/settings/departments', 'Departments'],
    ['/settings/account-access', 'Account access management'],
  ];
  for (const [route, heading] of routes) {
    await page.goto(route);
    await expect(page).toHaveURL(new RegExp(`${route.replaceAll('/', '\\/')}$`));
    await expect(page.getByRole('heading', { name: heading, exact: false })).toBeVisible();
    await expect(page).not.toHaveURL(/\/settings\/email/);
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${route.replaceAll('/', '\\/')}$`));
  }
});

test('restricted roles receive an access denied state for email settings', async ({ page }) => {
  const credentials = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), '../../.staging-demo-credentials.json'), 'utf8'));
  const employee = credentials.accounts['professional.employee@peoplepilot.local'];
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(employee.email);
  await page.locator('input[type="password"]').fill(employee.password);
  await page.getByRole('button', { name: /login/i }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });
  await page.goto('/settings/email');
  await expect(page).toHaveURL(/\/settings\/email$/);
  await expect(page.getByText('You do not have permission to manage organization email.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Email Settings' })).toHaveCount(0);
});
