const { test, expect } = require('@playwright/test')
const { bootApp, goTab, dialog, offerCard, openRow, saved, fixture } = require('./support/boot')

// State picker (wish-list #6): offers limited to other states are
// folded away on Offers and stay out of the opening plan.

const read = (f) => JSON.parse(fixture(f))

async function boot(page, seed) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}

test('your state is saved from Settings', async ({ page }) => {
  await boot(page)
  await goTab(page, 'settings')
  await page.locator('#set_state').selectOption('IN')
  await expect(page.locator('.toast')).toContainText('Saved')
  expect((await saved(page, 'config')).state).toBe('IN')
})

test('an offer only for another state is folded away and out of the plan', async ({ page }) => {
  const config = read('config.json'), offers = read('offers.json')
  config.state = 'IN'
  offers.find((o) => o.id === 'seed_test_02').states = ['OH']
  const { errors } = await boot(page, { 'bb_local_db/config.json': JSON.stringify(config), 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await expect(page.locator('[data-list="rank"]')).not.toContainText('Testbank')
  await expect(page.locator('[data-fold="g5"] summary')).toHaveText('Not in your state2')
  await expect(page.locator('#plan-strip')).not.toContainText('Working it out')
  await expect(page.locator('#plan-strip')).not.toContainText('Testbank')
  const d = await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))
  await expect(d.locator('.d-note')).toHaveText('Only for people in OH.')
  await expect(d.getByRole('button', { name: 'Open', exact: true })).toBeDisabled()
  expect(errors).toEqual([])
})

test('an offer in your state, or with no states on file, ranks as usual', async ({ page }) => {
  const config = read('config.json'), offers = read('offers.json')
  config.state = 'OH'
  offers.find((o) => o.id === 'seed_test_02').states = ['OH', 'IN']
  await boot(page, { 'bb_local_db/config.json': JSON.stringify(config), 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  const rows = page.locator('[data-list="rank"] .item')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(0)).toContainText('Testbank & Trust')
  await expect(rows.nth(2)).toContainText('Fixture Federal Credit Union')
  await expect((await openRow(page, rows.nth(0))).locator('.facts')).toContainText('OH, IN')
})

test('the states an offer is open in are set when editing it', async ({ page }) => {
  await boot(page)
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, 'Fixture Federal Credit Union', 'Me'))
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).locator('#eo_states').fill('in, oh, xx, IN')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await saved(page, 'offers')).find((o) => o.id === 'seed_test_01').states).toEqual(['IN', 'OH'])
})
