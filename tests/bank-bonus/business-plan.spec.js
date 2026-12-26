const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, offerCard, openRow, openPlan, saved } = require('./support/boot')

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
  // One line, for the business only.
  await expect(offerCard(page, 'Bizbank')).toHaveCount(1)
  const d = await openRow(page, offerCard(page, 'Bizbank', 'Business'))
  await expect(d.locator('.facts')).toContainText('No, business offers stay out unless you add them')
  await d.getByRole('button', { name: 'Add it' }).click()
  await expect.poll(async () => (await saved(page, 'config')).planInclude).toEqual(['o_biz'])
  await openPlan(page)
  await expect(d.locator('.plan-item')).toHaveCount(5)
  await expect(d.locator('.plan-item', { hasText: 'Bizbank' })).toContainText('$2,000 moved in when you open it')
  await goTab(page, 'offers')
  await openRow(page, offerCard(page, 'Bizbank', 'Business'))
  await d.getByRole('button', { name: 'Take it out' }).click()
  await openPlan(page)
  await expect(d.locator('.plan-item')).toHaveCount(4)
  expect(errors).toEqual([])
})
