const { test, expect } = require('@playwright/test')
const { bootApp, goTab, offerCard, fixture } = require('./support/boot')

// Step 6 of the build (Isaiah, Dec 5): a card per person with Open, Ignore and
// Terms; tapping a card edits it; Ignore is per person and lasts until the
// terms change; Delete lives in the edit dialog.

const store = (page, f) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), 'bb_local_db/' + f)

async function boot(page, seed) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}

test('each offer has a card per person with Open, Ignore and Terms', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await expect(offerCard(page, 'Testbank & Trust')).toHaveCount(2)
  const me = offerCard(page, 'Testbank & Trust', 'Me')
  await expect(me.locator('.offer-actions button, .offer-actions a')).toHaveText(['Open', 'Ignore', 'Terms'])
  // Tapping the card opens it for editing.
  await me.locator('.rank-uses').click()
  await expect(page.locator('.modal-ov')).toContainText('Edit Testbank & Trust')
  await expect(page.locator('.modal-ov').getByRole('button', { name: 'Delete' })).toBeVisible()
  await page.locator('.modal-ov').getByRole('button', { name: 'Cancel' }).click()
  expect(errors).toEqual([])
})

test("Ignore hides one person's card, leaves the other's, and takes it out of the plan", async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await offerCard(page, 'Testbank & Trust', 'Me').getByRole('button', { name: 'Ignore' }).click()
  await expect(page.locator('.toast').last()).toContainText('Testbank & Trust ignored for Me')
  await expect(offerCard(page, 'Testbank & Trust')).toHaveCount(1)
  await expect(offerCard(page, 'Testbank & Trust', 'Sam')).toHaveCount(1)
  const ignored = page.locator('#section-offers .offer-ignored')
  await expect(ignored).toHaveCount(1)
  await expect(ignored).toContainText('Testbank & Trust')
  await expect(ignored).toContainText('Ignored 11/26/26')
  const cfg = await store(page, 'config.json')
  expect(Object.keys(cfg.ignored)).toEqual(['seed_test_02|Me'])
  await expect(page.locator('#section-offers .plan-card')).not.toContainText('Testbank & Trust (Me)')
  // It stays ignored after a reload.
  await page.reload()
  await goTab(page, 'offers')
  await expect(page.locator('#section-offers .offer-ignored')).toHaveCount(1)
  expect(errors).toEqual([])
})

test('an ignored offer comes back with a note when its terms change', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await offerCard(page, 'Testbank & Trust', 'Sam').getByRole('button', { name: 'Ignore' }).click()
  await expect(offerCard(page, 'Testbank & Trust', 'Sam')).toHaveCount(0)
  // The weekly review raises the bonus.
  offers.find((o) => o.id === 'seed_test_02').bonus = 600
  await page.evaluate((o) => localStorage.setItem('bb_local_db/offers.json', o), JSON.stringify(offers))
  await page.reload()
  await goTab(page, 'offers')
  const back = offerCard(page, 'Testbank & Trust', 'Sam')
  await expect(back).toHaveCount(1)
  await expect(back).toContainText('Back from Ignored: the terms changed since 11/26/26')
  await expect(page.locator('#section-offers .offer-ignored')).toHaveCount(0)
  expect(errors).toEqual([])
})

test("Open on one person's card opens it for them and keeps the other's card", async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await offerCard(page, 'Fixture Federal Credit Union', 'Me').getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText('Fixture Federal Credit Union opened for Me')
  const accounts = await store(page, 'accounts.json')
  const made = accounts.find((a) => a.offerId === 'seed_test_01')
  expect(made.person).toBe('Me')
  expect(made.status).toBe('open')
  expect((await store(page, 'offers.json')).find((o) => o.id === 'seed_test_01').status).toBe('backlog')
  await expect(offerCard(page, 'Fixture Federal Credit Union', 'Sam').getByRole('button', { name: 'Open', exact: true })).toBeVisible()
  await expect(offerCard(page, 'Fixture Federal Credit Union', 'Me').locator('.rank-group')).toHaveText('Already have one')
  // When the last person opens it, the offer leaves the list.
  await offerCard(page, 'Fixture Federal Credit Union', 'Sam').getByRole('button', { name: 'Open', exact: true }).click()
  await expect.poll(async () => (await store(page, 'offers.json')).find((o) => o.id === 'seed_test_01').status).toBe('archived')
  await expect(offerCard(page, 'Fixture Federal Credit Union')).toHaveCount(0)
  expect(errors).toEqual([])
})

test("the plan's old skips become ignores when the data is brought up to date", async ({ page }) => {
  const config = JSON.parse(fixture('config.json'))
  config.dataVersion = 2
  config.plan = { horizonDays: 182, perPeriod: 3, skipped: ['seed_test_02|Sam'] }
  const { errors } = await boot(page, { 'bb_local_db/config.json': JSON.stringify(config) })
  await goTab(page, 'offers')
  await expect(offerCard(page, 'Testbank & Trust', 'Sam')).toHaveCount(0)
  await expect(page.locator('#section-offers .offer-ignored')).toContainText('Testbank & Trust')
  await page.locator('#section-offers .offer-ignored').getByRole('button', { name: 'Bring back' }).click()
  await expect(offerCard(page, 'Testbank & Trust', 'Sam')).toHaveCount(1)
  const cfg = await store(page, 'config.json')
  expect(cfg.dataVersion).toBe(3)
  expect(cfg.plan.skipped).toBeUndefined()
  expect(cfg.ignored).toEqual({})
  expect(errors).toEqual([])
})
