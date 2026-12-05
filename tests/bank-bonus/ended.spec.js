const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, offerCard } = require('./support/boot')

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
  await goTab(page, 'offers')
  const card = offerCard(page, 'Fixture Federal Credit Union', 'Me')
  await expect(card).toContainText("Ended: no longer on the bank's page")
  await expect(card.locator('.rank-group')).toHaveText('Offer ended')
  await expect(page.locator('#section-offers .plan-card')).toContainText('The plan suggests 2 new accounts')
  await card.locator('.card-title').click()
  const dlg = page.locator('.modal-ov:not([data-closing]) .modal-card')
  await expect(dlg.locator('#eo_ended')).toBeChecked()
  await dlg.locator('#eo_ended').uncheck()
  await dlg.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.locator('.toast').last()).toContainText('saved')
  const saved = (await inStore(page, 'offers.json')).find((o) => o.id === 'seed_test_01')
  expect(saved.ended).toBeUndefined()
  expect(errors).toEqual([])
})
