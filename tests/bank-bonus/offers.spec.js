const { test, expect } = require('@playwright/test')
const { bootApp, goTab, offerCard, openRow, fixture, approveOpen } = require('./support/boot')

// Isaiah, Dec 5: a line per person; tapping it shows the offer with Open, Ignore
// and Terms. Ignore is per person and lasts until the terms change.

const store = (page, f) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), 'bb_local_db/' + f)

async function boot(page, seed) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}

const ignored = (page) => page.locator('[data-fold="ignored"]')

test('each offer has a line per person, and its page has Open, Ignore and Terms', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await expect(offerCard(page, 'Testbank & Trust')).toHaveCount(2)
  const line = offerCard(page, 'Testbank & Trust', 'Me')
  await expect(line).toContainText('2 direct deposits totaling $2,500, $1,500 kept 60 days')
  await expect(line.locator('.amt')).toHaveText('$500')
  await expect(line.locator('.per')).toHaveAttribute('title', '$267 an hour after tax')
  const d = await openRow(page, line)
  await expect(d.locator('.d-btns > *')).toHaveText(['Open', 'Ignore', 'Find terms'])
  await expect(d.locator('.facts')).toContainText('60 days from opening')
  // Back returns to the list where it was.
  await d.getByRole('button', { name: 'Offers' }).click()
  await expect(page.locator('#section-offers')).toBeVisible()
  expect(errors).toEqual([])
})

test("Ignore hides one person's line, leaves the other's, and Undo or Bring back returns it", async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))).getByRole('button', { name: 'Ignore' }).click()
  await expect(page.locator('.toast')).toContainText('Testbank & Trust ignored for Me')
  // A phone goes back to the list.
  const rank = page.locator('[data-list="rank"]')
  await expect(rank.locator('.item', { hasText: 'Testbank' })).toHaveCount(1)
  expect(Object.keys((await store(page, 'config.json')).ignored)).toEqual(['seed_test_02|Me'])
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(rank.locator('.item', { hasText: 'Testbank' })).toHaveCount(2)
  await (await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))).getByRole('button', { name: 'Ignore' }).click()
  // It stays ignored after a reload.
  await page.reload()
  await goTab(page, 'offers')
  await ignored(page).locator('summary').click()
  await expect(ignored(page)).toContainText('Ignored November 26')
  await ignored(page).getByRole('button', { name: 'Bring back' }).click()
  await expect(rank.locator('.item', { hasText: 'Testbank' })).toHaveCount(2)
  expect((await store(page, 'config.json')).ignored).toEqual({})
  expect(errors).toEqual([])
})

test('an ignored offer comes back with a note when its terms change', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'Testbank & Trust', 'Sam'))).getByRole('button', { name: 'Ignore' }).click()
  await expect(ignored(page)).toHaveCount(1)
  // The weekly review raises the bonus.
  offers.find((o) => o.id === 'seed_test_02').bonus = 600
  await page.evaluate((o) => localStorage.setItem('bb_local_db/offers.json', o), JSON.stringify(offers))
  await page.reload()
  await goTab(page, 'offers')
  await expect(ignored(page)).toHaveCount(0)
  await expect(page.locator('[data-list="rank"] .item', { hasText: 'Testbank' }).filter({ hasText: 'Sam' })).toContainText('Terms changed since you ignored it November 26')
  expect(errors).toEqual([])
})

test("opening it for one person keeps it for the other; with everyone in, it leaves the list", async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await approveOpen(page, offerCard(page, 'Fixture Federal Credit Union', 'Me'))
  const made = (await store(page, 'accounts.json')).find((a) => a.offerId === 'seed_test_01')
  expect(made.person).toBe('Me')
  expect(made.status).toBe('open')
  const status = async () => (await store(page, 'offers.json')).find((o) => o.id === 'seed_test_01').status
  expect(await status()).toBe('backlog')
  await goTab(page, 'offers')
  await expect(page.locator('[data-list="rank"] .item', { hasText: 'Fixture Federal' })).toHaveCount(1)
  await expect(page.locator('[data-fold="g3"]')).toContainText('Has one open')
  await approveOpen(page, offerCard(page, 'Fixture Federal Credit Union', 'Sam'))
  await expect.poll(status).toBe('archived')
  await goTab(page, 'offers')
  await expect(offerCard(page, 'Fixture Federal Credit Union')).toHaveCount(0)
  expect(errors).toEqual([])
})

test("the plan's old skips become ignores when the data is brought up to date", async ({ page }) => {
  const config = JSON.parse(fixture('config.json'))
  config.dataVersion = 2
  config.plan = { horizonDays: 182, perPeriod: 3, skipped: ['seed_test_02|Sam'] }
  const { errors } = await boot(page, { 'bb_local_db/config.json': JSON.stringify(config) })
  await goTab(page, 'offers')
  await ignored(page).locator('summary').click()
  await ignored(page).getByRole('button', { name: 'Bring back' }).click()
  await expect(ignored(page)).toHaveCount(0)
  const cfg = await store(page, 'config.json')
  expect(cfg.dataVersion).toBe(4)
  expect(cfg.plan.skipped).toBeUndefined()
  expect(cfg.ignored).toEqual({})
  expect(errors).toEqual([])
})
