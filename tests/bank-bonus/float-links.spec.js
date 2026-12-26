const { test, expect } = require('@playwright/test')
const { bootApp, goTab, offerCard, openRow, openPlan, dialog, fixture } = require('./support/boot')

// Isaiah, Dec 4: an easy view of the cash in accounts, a click from an offer to its bank's
// page, and Business only on business offers.

async function boot(page, seed) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}

async function offerPage(page, bank, person) {
  await goTab(page, 'offers')
  return openRow(page, offerCard(page, bank, person))
}

test('Today opens the cash in accounts and which ones hold it', async ({ page }) => {
  const { errors } = await boot(page)
  await page.locator('#section-today').getByRole('button', { name: /\$2,200, your limit is \$25,000/ }).click()
  const dlg = dialog(page)
  await expect(dlg).toContainText('$2,200 in them now')
  await expect(dlg).toContainText('$22,800 to spare')
  await expect(dlg.locator('.item')).toHaveCount(2)
  await expect(dlg.locator('.item', { hasText: 'Openbank One' })).toContainText('$1,000')
  await expect(dlg.locator('.item', { hasText: 'Paid Out Bank' })).toContainText('$1,200')
  // Second Savings has no deposit in yet, so it holds nothing.
  await expect(dlg).not.toContainText('Second Savings')
  expect(errors, errors.join('\n')).toEqual([])
})

test("Terms opens an offer's bank page; without one it searches for it", async ({ page }) => {
  const { errors } = await boot(page)
  const d = await offerPage(page, 'Testbank & Trust', 'Me')
  // No link yet: the button searches for the bank's own page instead.
  await expect(d.getByRole('link', { name: 'Find terms' })).toHaveAttribute('href', /^https:\/\/www\.google\.com\/search\?q=Testbank/)
  await d.getByRole('button', { name: 'Edit terms' }).click()
  const dlg = dialog(page)
  await dlg.locator('#eo_bank').fill('https://bank.example/checking-bonus')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(d.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', 'https://bank.example/checking-bonus')
  await expect(d.getByRole('link', { name: 'Terms' })).toHaveAttribute('rel', 'noopener noreferrer')
  await expect
    .poll(async () => {
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/offers.json') || '[]'))
      const o = stored.find((x) => x.institution === 'Testbank & Trust')
      return o && o.source && o.source.bank
    })
    .toBe('https://bank.example/checking-bonus')
  expect(errors, errors.join('\n')).toEqual([])
})

test('Edit refuses a bank page that is not https', async ({ page }) => {
  const { errors } = await boot(page)
  const d = await offerPage(page, 'Testbank & Trust', 'Me')
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).locator('#eo_bank').fill('javascript:window.__pwned=1')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(d.locator('a.btn')).toHaveText('Find terms')
  expect(await page.evaluate(() => window.__pwned)).toBeFalsy()
  expect(errors, errors.join('\n')).toEqual([])
})

test('Business shows only on business offers', async ({ page }) => {
  const config = JSON.parse(fixture('config.json'))
  config.people = ['Me', 'Sam', 'Business']
  const offers = JSON.parse(fixture('offers.json'))
  offers.push({ ...offers[0], id: 'o_biz', institution: 'Biz Bank', person: 'Business' })
  const { errors } = await boot(page, {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/offers.json': JSON.stringify(offers),
  })
  await goTab(page, 'offers')
  // A personal offer has a line for Me and Sam, none for Business.
  await expect(offerCard(page, 'Testbank & Trust')).toHaveCount(2)
  await expect(offerCard(page, 'Testbank & Trust', 'Business')).toHaveCount(0)
  await expect(offerCard(page, 'Biz Bank')).toHaveCount(1)
  await expect(offerCard(page, 'Biz Bank', 'Business')).toHaveCount(1)
  expect(errors, errors.join('\n')).toEqual([])
})

test('an offer past its end date leaves the list and the plan', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers.find((o) => o.institution === 'Testbank & Trust').expires = '2026-11-01'
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await expect(page.locator('[data-list="rank"]')).not.toContainText('Testbank')
  await page.locator('[data-fold="g6"] summary').click()
  await expect(page.locator('[data-fold="g6"] .item')).toHaveCount(2)
  await expect(page.locator('[data-fold="g6"] .item').first()).toContainText('Ended November 1')
  await expect((await openPlan(page)).locator('.plan-item', { hasText: 'Testbank' })).toHaveCount(0)
  expect(errors, errors.join('\n')).toEqual([])
})

test('an offer says when it ends, and Edit can set it', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers.find((o) => o.institution === 'Testbank & Trust').expires = '2026-12-05'
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  // Only one ending within two weeks is a warning.
  await expect(offerCard(page, 'Testbank & Trust', 'Me').locator('.late')).toHaveText('Ends December 5, in 9 days')
  await expect(offerCard(page, 'Fixture Federal Credit Union', 'Me')).not.toContainText('Ends')
  const d = await offerPage(page, 'Fixture Federal Credit Union', 'Me')
  await expect(d.locator('.facts')).toContainText('No end date on file')
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).locator('#eo_expires').fill('2027-03-31')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(d.locator('.facts')).toContainText('March 31')
  await goTab(page, 'offers')
  const line = offerCard(page, 'Fixture Federal Credit Union', 'Me')
  await expect(line).toContainText('Ends March 31')
  await expect(line.locator('.late')).toHaveCount(0)
  expect(errors, errors.join('\n')).toEqual([])
})
