const { test, expect } = require('@playwright/test')
const { bootApp, goTab, fixture } = require('./support/boot')

// Isaiah, Dec 4: an easy view of the float, a click from an offer to its bank's
// page, and Business only on business offers.

async function boot(page, seed) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}

test('Today shows the float and which accounts hold it', async ({ page }) => {
  const { errors } = await boot(page)
  const card = page.locator('#section-today .float-card')
  await expect(card.locator('.card-header')).toHaveText('💵 Float: $2,200 of $25,000')
  await expect(card).toContainText('$22,800 free')
  await expect(card.locator('.list-item')).toHaveCount(2)
  await expect(card.locator('.list-item', { hasText: 'Openbank One' })).toContainText('$1,000')
  await expect(card.locator('.list-item', { hasText: 'Paid Out Bank' })).toContainText('$1,200')
  // Second Savings has no deposit in yet, so it holds nothing.
  await expect(card).not.toContainText('Second Savings')
  expect(errors, errors.join('\n')).toEqual([])
})

test('the float figure on Offers opens the same view', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await page.locator('#section-offers .rank-summary').getByRole('button', { name: /Float in use/ }).click()
  await expect(page.locator('.modal-card .float-card')).toContainText('Openbank One')
  expect(errors, errors.join('\n')).toEqual([])
})

test("an offer's name links to its bank page, and Edit can set it", async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  const card = page.locator('#section-offers .card', { hasText: 'Testbank & Trust' })
  await expect(card.locator('.card-title a')).toHaveCount(0)
  await card.getByRole('button', { name: 'Edit' }).click()
  const dlg = page.locator('.modal-ov')
  await dlg.locator('#eo_bank').fill('https://bank.example/checking-bonus')
  await dlg.getByRole('button', { name: 'Save' }).click()
  const after = page.locator('#section-offers .card', { hasText: 'Testbank & Trust' })
  await expect(after.locator('.card-title a')).toHaveAttribute('href', 'https://bank.example/checking-bonus')
  await expect(after.locator('.card-title a')).toHaveAttribute('rel', 'noopener noreferrer')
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
  await goTab(page, 'offers')
  const card = page.locator('#section-offers .card', { hasText: 'Testbank & Trust' })
  await card.getByRole('button', { name: 'Edit' }).click()
  const dlg = page.locator('.modal-ov')
  await dlg.locator('#eo_bank').fill('javascript:window.__pwned=1')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('#section-offers .card', { hasText: 'Testbank & Trust' }).locator('.card-title a')).toHaveCount(0)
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
  const personal = page.locator('#section-offers .card', { hasText: 'Testbank & Trust' })
  await expect(personal.locator('.elig')).toContainText('Me:')
  await expect(personal.locator('.elig')).not.toContainText('Business')
  const biz = page.locator('#section-offers .card', { hasText: 'Biz Bank' })
  await expect(biz.locator('.elig')).toContainText('Business:')
  await expect(biz.locator('.elig')).not.toContainText('Me:')
  await personal.getByRole('button', { name: 'Move to Planned' }).click()
  const chooser = page.locator('.modal-ov')
  await expect(chooser.getByRole('button', { name: 'Me', exact: true })).toBeVisible()
  await expect(chooser.getByRole('button', { name: /Business/ })).toHaveCount(0)
  expect(errors, errors.join('\n')).toEqual([])
})

test('an offer past its end date drops to the bottom and out of the plan', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  const top = offers.find((o) => o.institution === 'Testbank & Trust')
  top.expires = '2026-11-01'
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  const cards = page.locator('#section-offers .card')
  await expect(cards.last()).toContainText('Testbank & Trust')
  await expect(cards.last().locator('.rank-group')).toHaveText('⌛ Offer ended')
  await expect(page.locator('#section-offers .plan-card')).not.toContainText('Testbank & Trust')
  expect(errors, errors.join('\n')).toEqual([])
})

test('each offer card says when the offer ends, and Edit can set it', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers.find((o) => o.institution === 'Testbank & Trust').expires = '2026-12-05'
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  const tb = page.locator('#section-offers .card', { hasText: 'Testbank & Trust' })
  await expect(tb.locator('.rank-ends')).toContainText('(in 9 days)')
  await expect(tb.locator('.rank-ends')).toHaveClass(/rank-ends-soon/)
  const fcu = page.locator('#section-offers .card', { hasText: 'Fixture Federal Credit Union' })
  await expect(fcu.locator('.rank-ends')).toHaveText('No end date on file')
  await fcu.getByRole('button', { name: 'Edit' }).click()
  await page.locator('.modal-ov #eo_expires').fill('2027-03-31')
  await page.locator('.modal-ov').getByRole('button', { name: 'Save' }).click()
  const after = page.locator('#section-offers .card', { hasText: 'Fixture Federal Credit Union' })
  await expect(after.locator('.rank-ends')).toContainText('(in 125 days)')
  await expect(after.locator('.rank-ends')).not.toHaveClass(/rank-ends-soon/)
  expect(errors, errors.join('\n')).toEqual([])
})
