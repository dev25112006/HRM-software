const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

test('pricing shows plan limits, registered user fees, billing periods, and tax wording', async ({ page }) => {
  const credentialsPath = path.resolve(process.cwd(), '../../.staging-demo-credentials.json');
  const credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
  const admin = credentials.accounts['professional.admin@peoplepilot.local'];
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(admin.email);
  await page.locator('input[type="password"]').fill(admin.password);
  await page.getByRole('button', { name: /login/i }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });

  await page.goto('/pricing', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Plans and pricing' })).toBeVisible();
  await expect(page.getByText('Taxes are not included in the displayed amounts.')).toBeVisible();

  const professional = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Professional', exact: true }) });
  await expect(professional).toContainText('Up to 15 employees');
  await expect(professional).toContainText('Up to 15 registered users');
  await expect(professional).toContainText('₹2,699.00');
  await expect(professional).toContainText('₹29,666.00');
  await expect(professional).toContainText('₹49.00 per registered user / month');

  const enterprise = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Enterprise', exact: true }) });
  await expect(enterprise).toContainText('Up to 60 employees');
  await expect(enterprise).toContainText('Up to 60 registered users');
  await expect(enterprise).toContainText('₹8,999.00');
  await expect(enterprise).toContainText('₹98,989.00');
  await expect(enterprise).toContainText('₹59.00 per registered user / month');
  fs.mkdirSync(path.resolve(process.cwd(), '../../.qa-live'), { recursive: true });
  await page.screenshot({ path: path.resolve(process.cwd(), '../../.qa-live/pricing-post-deployment.png'), fullPage: true });
});
