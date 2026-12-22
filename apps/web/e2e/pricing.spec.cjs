const { test, expect } = require('@playwright/test');

test('pricing shows plan limits, registered user fees, billing periods, and tax wording', async ({ page }) => {
  await page.goto('/pricing', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Plans and pricing' })).toBeVisible();
  await expect(page.getByText('Taxes are not included in the displayed amounts.')).toBeVisible();

  const professional = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Professional', exact: true }) });
  await expect(professional).toContainText('Up to 15 employees');
  await expect(professional).toContainText('Up to 10 registered users');
  await expect(professional).toContainText('₹2,699.00');
  await expect(professional).toContainText('₹29,666.00');
  await expect(professional).toContainText('₹49.00 per registered user / month');

  const enterprise = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Enterprise', exact: true }) });
  await expect(enterprise).toContainText('Up to 60 employees');
  await expect(enterprise).toContainText('Up to 50 registered users');
  await expect(enterprise).toContainText('₹8,999.00');
  await expect(enterprise).toContainText('₹98,989.00');
  await expect(enterprise).toContainText('₹59.00 per registered user / month');
});
