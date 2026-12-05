const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, offerCard } = require('./support/boot')

// Business offers (Isaiah, Dec 5): each is only for the business, never for the
// two people, and stays out of the opening plan until he adds it by hand. An
// added one doesn't use the paycheck: its deposit is moved in when it opens.

const FIX = path.join(__dirname, 'fixtures', 'db')
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'))

test('a business offer stays out of the plan until added by hand', async ({ page }) => {
  const config = load('config.json')
  config.people = ['Me', 'Sam', 'Business']
  const offers = load('offers.json')
  offers.push({ ...offers[0], id: 'o_biz', institution: 'Bizbank', person: 'Business', bonus: 400, directDepositTotal: 2000, notes: '' })
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page, { seed: {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/offers.json': JSON.stringify(offers),
  } })
  await goTab(page, 'offers')
  // One card, for the business only.
  await expect(page.locator('#section-offers .offer-card', { hasText: 'Bizbank' })).toHaveCount(1)
  const card = offerCard(page, 'Bizbank', 'Business')
  await expect(card).toContainText('Business offer: not in the plan unless you add it')
  const plan = page.locator('#section-offers .plan-card')
  await expect(plan).toContainText('The plan suggests 4 new accounts')

  await card.getByRole('button', { name: 'Add to plan' }).click()
  await expect(page.locator('.toast').last()).toContainText('Bizbank is in the plan')
  const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/config.json')))
  expect(cfg.planInclude).toEqual(['o_biz'])
  await expect(plan).toContainText('The plan suggests 5 new accounts')
  await plan.getByRole('button', { name: 'See the plan' }).click()
  const item = page.locator('.modal-card .plan-item', { hasText: 'Bizbank (Business)' })
  await expect(item).toContainText('Business deposit: $2,000 moved in when you open it')
  await page.locator('.modal-card').getByRole('button', { name: 'Close', exact: true }).click()

  await offerCard(page, 'Bizbank', 'Business').getByRole('button', { name: 'Take out of plan' }).click()
  await expect(plan).toContainText('The plan suggests 4 new accounts')
  expect(errors).toEqual([])
})
