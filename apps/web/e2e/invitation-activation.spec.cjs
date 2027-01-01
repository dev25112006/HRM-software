const { test, expect } = require('@playwright/test');

test('invitation activation creates a session and redirects to the organization dashboard', async ({ page }) => {
  let activationPayload;
  await page.route('**/auth/activate', async (route) => {
    activationPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'set-cookie': 'access_token=mock-access; Path=/; HttpOnly; SameSite=Lax',
      },
      body: JSON.stringify({
        activated: true,
        user: { id: 'user-1', email: 'member@example.test', firstName: 'Member', lastName: 'User' },
        organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
        role: 'employee',
        permissions: ['employees.self.view'],
        mustChangePassword: false,
      }),
    });
  });
  await page.route('**/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { id: 'user-1', email: 'member@example.test', firstName: 'Member', lastName: 'User' },
        organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
        role: 'employee',
        permissions: ['employees.self.view'],
        planModules: ['employees'],
        mustChangePassword: false,
      }),
    });
  });

  await page.goto('/activate#token=short-secure-token');
  await page.getByLabel('Password', { exact: true }).fill('a-secure-password');
  await page.getByLabel('Confirm password', { exact: true }).fill('a-secure-password');
  await page.getByRole('button', { name: 'Activate account' }).click();

  await expect.poll(() => activationPayload).toMatchObject({
    token: 'short-secure-token',
    password: 'a-secure-password',
  });
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('normal login verifies the persisted password through the API and restores the dashboard session', async ({ page }) => {
  let loginPayload;
  await page.route('**/auth/login', async (route) => {
    loginPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      headers: {
        'set-cookie': 'access_token=mock-access; Path=/; HttpOnly; SameSite=Lax',
      },
      body: JSON.stringify({
        user: { id: 'user-1', email: 'member@example.test', firstName: 'Member', lastName: 'User' },
        organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
        role: 'employee',
        permissions: ['employees.self.view'],
        mustChangePassword: false,
      }),
    });
  });
  await page.route('**/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { id: 'user-1', email: 'member@example.test', firstName: 'Member', lastName: 'User' },
        organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
        role: 'employee',
        permissions: ['employees.self.view'],
        planModules: ['employees'],
        mustChangePassword: false,
      }),
    });
  });

  await page.goto('/login');
  await page.getByLabel('Email Address').fill('member@example.test');
  await page.getByLabel('Password', { exact: true }).fill('a-secure-password');
  await page.getByRole('button', { name: 'Login' }).click();

  await expect.poll(() => loginPayload).toMatchObject({
    email: 'member@example.test',
    password: 'a-secure-password',
  });
  await expect(page).toHaveURL(/\/dashboard$/);
});
