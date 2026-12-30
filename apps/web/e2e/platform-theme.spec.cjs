const { test, expect } = require('@playwright/test');

test('login is light by default and Super Admin theme is persistent and account scoped', async ({ page }) => {
  const runtimeErrors = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/auth/me')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'super-admin', email: 'admin@example.test', firstName: 'Platform', lastName: 'Admin' }, organization: null, role: 'platform_admin', permissions: ['platform.tenants.view', 'platform.tenants.manage'], planModules: [], mustChangePassword: false }) });
    if (url.pathname.endsWith('/platform/me')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'super-admin', email: 'admin@example.test', firstName: 'Platform', lastName: 'Admin', platformPermissions: ['platform.tenants.view', 'platform.tenants.manage', 'platform.plans.manage'] }) });
    if (url.pathname.endsWith('/platform/overview')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ totalOrganizations: 0, activeOrganizations: 0, suspendedOrganizations: 0, totalUsers: 0, totalEmployees: 0, activeSubscriptions: 0, trialSubscriptions: 0, expiredSubscriptions: 0, expiringSubscriptions: 0, availablePlans: 0, pendingPayments: 0, successfulPayments: 0, failedPayments: 0, verifiedRevenueMinor: 0, planDistribution: [], recentOrganizations: [], recentSubscriptions: [], recentPayments: [], recentActivities: [], monthlyMetrics: [] }) });
    if (url.pathname.endsWith('/settings/platform')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ companyName: 'People Pilot', companySlug: 'people-pilot', features: {} }) });
    if (url.pathname.endsWith('/admin/payments/payu/status')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ gateway: 'PayU', environment: 'test', providerMode: 'disabled', enabled: false, configured: false, configurationStatus: 'NOT_CONFIGURED', merchantKeyConfigured: false, merchantSaltConfigured: false, callbackUrlsConfigured: false, webhookUrlConfigured: false, successUrl: '', failureUrl: '', webhookUrl: '', encryptionConfigured: true, paymentEndpoint: 'https://test.payu.in/_payment', verifyEndpoint: 'https://test.payu.in/merchant/postservice.php?form=2', statistics: { pending: 0, succeeded: 0, failed: 0 }, lastSuccessful: null, lastFailed: null }) });
    if (url.origin === new URL(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000').origin) return route.continue();
    return route.abort();
  });
  const cspSession = await page.context().newCDPSession(page);
  await cspSession.send('Page.setBypassCSP', { enabled: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/login');
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('hrm.theme'))).toBeNull();

  await page.evaluate(() => localStorage.setItem('hrm.theme', 'light'));
  await page.goto('/platform/settings');
  await expect(page.getByRole('button', { name: 'Light theme' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Light theme' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(await page.evaluate(() => localStorage.getItem('hrm.theme'))).toBe('light');
  expect(await page.evaluate(() => localStorage.getItem('hrm.theme.platform'))).toBe('dark');

  await page.reload();
  await expect(page.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.getByRole('link', { name: 'Platform Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Platform Settings' }).last()).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  await page.getByRole('button', { name: 'Light theme' }).click();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  expect(await page.evaluate(() => localStorage.getItem('hrm.theme.platform'))).toBe('light');
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole('button', { name: 'Dark theme' })).toBeVisible();
  expect(runtimeErrors).toEqual([]);
});
