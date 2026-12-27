const { test, expect } = require('@playwright/test')
const path = require('path')
const { bootApp, goTab, dialog, setSetting, saved, offerCard } = require('./support/boot')

// Getting started (wish-list #5, #3, #2): a new user with no accounts sees the
// setup steps on Today, and one dialog explains the app.

test('with no accounts, Today walks through getting started', async ({ page }) => {
  const { errors } = await bootApp(page, { seed: { 'bb_local_db/accounts.json': '[]' } })
  const card = page.locator('#section-today .gs-card')
  await expect(card.locator('.gs-step b')).toHaveText(['Your paycheck', 'Accounts you already have', 'Pick an offer'])
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'get-started.png') })
  await card.getByRole('button', { name: 'How it works' }).click()
  await expect(dialog(page).locator('.how-item b')).toHaveText(['A bank bonus', 'Direct deposit', 'What can go wrong', 'The offers', 'Your plan', 'Best pay for your time'])
  await dialog(page).locator('.modal-x').click()
  await card.getByRole('button', { name: 'See offers' }).click()
  await page.locator('#section-offers').getByRole('button', { name: 'How it works' }).click()
  await expect(dialog(page)).toContainText('What can go wrong')
  await page.keyboard.press('Escape')
  await goTab(page, 'today')
  await card.getByRole('button', { name: 'Enter your pay' }).click()
  await expect(page.locator('#section-settings')).toBeVisible()
  // The Home Screen line goes to the steps for it, not the top of Settings.
  await goTab(page, 'today')
  await card.getByRole('button', { name: 'Put the app on your Home Screen' }).click()
  await expect(page.locator('#set-install')).toBeInViewport()
  expect(errors).toEqual([])
})

test('Today shows the usual view once an account exists', async ({ page }) => {
  await bootApp(page)
  await expect(page.locator('#section-today')).toBeVisible()
  await expect(page.locator('#section-today .gs-card')).toHaveCount(0)
})

test('the tax rate is set in Settings and changes the ranking', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  await bootApp(page)
  await goTab(page, 'settings')
  await expect(page.locator('#set_tax')).toHaveValue('16.75')
  await setSetting(page, 'tax', '30')
  expect((await saved(page, 'config')).taxRate).toBe(0.3)
  await goTab(page, 'offers')
  // Testbank: $500 × 0.7 = $350, less $13 after-tax lost interest, over 90 minutes = $224 an hour.
  await expect(offerCard(page, 'Testbank & Trust', 'Me').locator('.per')).toHaveAttribute('title', '$224 an hour after tax')
})
