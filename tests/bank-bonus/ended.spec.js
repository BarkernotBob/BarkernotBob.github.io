const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, offerCard, openRow, openPlan, dialog } = require('./support/boot')

// Ended offers stay on file, marked (Isaiah, Dec 5: "if any have fully ended
// mark that as well"). ended: true means the bank's page no longer shows it.

const FIX = path.join(__dirname, 'fixtures', 'db')
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'))
const inStore = (page, f) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), 'bb_local_db/' + f)

test('an offer gone from the bank\'s page shows as ended and can be brought back', async ({ page }) => {
  const offers = load('offers.json')
  offers[0].ended = true
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page, { seed: { 'bb_local_db/offers.json': JSON.stringify(offers) } })
  const d = await openPlan(page)
  await expect(d.locator('.plan-item')).toHaveCount(2)
  await goTab(page, 'offers')
  // Folded away, never in the way.
  await expect(page.locator('[data-fold="g6"] summary')).toHaveText('Ended2')
  await expect(page.locator('[data-list="rank"]')).not.toContainText('Fixture Federal')
  await openRow(page, offerCard(page, 'Fixture Federal Credit Union', 'Me'))
  await expect(d.locator('.facts')).toContainText("no longer on the bank's page")
  await expect(d.getByRole('button', { name: 'Open', exact: true })).toBeDisabled()
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await expect(dialog(page).locator('#eo_ended')).toBeChecked()
  await dialog(page).locator('#eo_ended').uncheck()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await inStore(page, 'offers.json')).find((o) => o.id === 'seed_test_01').ended).toBeUndefined()
  await expect(d.getByRole('button', { name: 'Open', exact: true })).toBeEnabled()
  expect(errors).toEqual([])
})
