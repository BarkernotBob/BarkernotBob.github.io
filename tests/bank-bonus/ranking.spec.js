const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, offerCard, openRow, openPlan, setSetting, dialog, saved } = require('./support/boot')

// Offer ranking (design agreed Nov 2026): after-tax dollars per hour of time,
// less lost savings interest and fees; deposits stay until closing.
//
// Fixture terms, worked by hand with the defaults (30 open, 30 close, 15 a
// transfer, 30 balance upkeep, 4% savings, 30 days for a bonus to post):
// - Testbank & Trust: $500, $2,500 in 2 deposits, $1,500 for 60 days, 60-day window.
//   Open 90 days. Deposits cover the balance, so no transfer in. Lost interest
//   $16; 90 minutes; $267/hr.
// - Fixture FCU: $300, one $1,000 deposit, 90-day window, open 120 days.
//   Lost interest $10; 60 minutes; $240/hr. No fee on file.
// Float in use: Openbank One $1,000 and Paid Out Bank $1,200 have deposits in.

const FIX = path.join(__dirname, 'fixtures', 'db')

async function boot(page, seed) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}
const read = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'))
async function facts(page, bank, person = 'Me') {
  await goTab(page, 'offers')
  return (await openRow(page, offerCard(page, bank, person))).locator('.facts')
}
const per = (page, bank) => offerCard(page, bank, 'Me').locator('.per')

test('Offers are ranked by dollars per hour, with what each uses on its page', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  // A line for each person: Testbank for Me and Sam, then Fixture FCU.
  const lines = page.locator('[data-list="rank"] .item')
  await expect(lines).toHaveCount(4)
  await expect(lines.nth(0)).toContainText('Testbank & Trust')
  await expect(lines.nth(0).locator('.per')).toHaveAttribute('title', '$267 an hour after tax')
  await expect(lines.nth(1)).toContainText('Testbank & Trust')
  await expect(lines.nth(2)).toContainText('Fixture Federal Credit Union')
  await expect(lines.nth(2).locator('.per')).toHaveAttribute('title', '$240 an hour after tax')
  const f = await facts(page, 'Testbank & Trust')
  await expect(f).toContainText('About 1 hr 30 min')
  await expect(f).toContainText('$2,500, costing $16 in interest')
  await expect(await facts(page, 'Fixture Federal Credit Union')).toContainText(/Monthly fee\s*None/)
  expect(errors).toEqual([])
})

test('changing how pay for an hour is worked out re-orders the offers and is saved', async ({ page }) => {
  await boot(page)
  await goTab(page, 'settings')
  await page.locator('[data-fold="minutes"] summary').click()
  await setSetting(page, 'upkeep', '120')
  const ranking = (await saved(page, 'config')).ranking
  expect(ranking.minutes.upkeep).toBe(120)
  await goTab(page, 'offers')
  // Testbank now takes 180 minutes ($133/hr), so Fixture FCU moves ahead.
  const lines = page.locator('[data-list="rank"] .item')
  await expect(lines.nth(0)).toContainText('Fixture Federal Credit Union')
  await expect(lines.nth(2)).toContainText('Testbank & Trust')
  await expect(lines.nth(2).locator('.per')).toHaveAttribute('title', '$133 an hour after tax')
})

test('a fee is paid or avoided, whichever pays more per hour, and too little cash is flagged', async ({ page }) => {
  const offers = read('offers.json')
  // $15 a month, 1 grace month, avoidable by 10 purchases a month: open 120 days
  // is 4 months, 3 with the fee. Paying costs $45 ($195/hr); avoiding costs
  // 30 minutes of purchases ($160/hr), so paying wins.
  offers.find((o) => o.id === 'seed_test_01').fee = { monthly: 15, graceMonths: 1, avoid: [{ type: 'purchases', count: 10 }], earlyCloseFee: null, earlyCloseDays: null, minutes: null }
  offers.find((o) => o.id === 'seed_test_02').minBalance = 30000
  await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await expect(per(page, 'Fixture Federal Credit Union')).toHaveAttribute('title', '$195 an hour after tax')
  await expect(await facts(page, 'Fixture Federal Credit Union')).toContainText("You'd pay $45 in all. Skipping it takes more time or cash than that's worth.")
  await expect(await facts(page, 'Testbank & Trust')).toContainText('$30,000')
  await expect(page.locator('#section-detail')).toContainText("Your limit leaves $22,800")
})

test('the waiver switch decides pay or avoid, and an offer can set its own minutes', async ({ page }) => {
  const offers = read('offers.json')
  const fcu = offers.find((o) => o.id === 'seed_test_01')
  // As above, paying the $45 wins on its own ($195/hr). "I'll meet the waiver"
  // keeps only the purchases: 30 more minutes, $160/hr. Opening set to 60
  // minutes for this offer makes it 120 minutes, $120/hr.
  fcu.fee = { monthly: 15, graceMonths: 1, avoid: [{ type: 'purchases', count: 10 }], expectAvoid: true }
  fcu.time = { open: 60 }
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await expect(per(page, 'Fixture Federal Credit Union')).toHaveAttribute('title', '$120 an hour after tax')
  const f = await facts(page, 'Fixture Federal Credit Union')
  await expect(f).toContainText('To skip it: 10 purchases a month')
  await expect(f).toContainText('About 2 hr')
  expect(errors).toEqual([])
})

test("a waiver the app can't check (age, another product) only counts once you say you'll meet it", async ({ page }) => {
  const offers = read('offers.json')
  const fcu = offers.find((o) => o.id === 'seed_test_01')
  fcu.fee = { monthly: 15, graceMonths: 1, avoid: [{ type: 'age', kind: 'under', age: 25 }, { type: 'product', text: 'a car loan' }] }
  await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await expect(per(page, 'Fixture Federal Credit Union')).toHaveAttribute('title', '$195 an hour after tax')
  fcu.fee.expectAvoid = true
  await page.evaluate((o) => localStorage.setItem('bb_local_db/offers.json', o), JSON.stringify(offers))
  await page.reload()
  await goTab(page, 'offers')
  await expect(per(page, 'Fixture Federal Credit Union')).toHaveAttribute('title', '$240 an hour after tax')
})

test('older data is brought up to the current version on load and saved with it', async ({ page }) => {
  await boot(page)
  await goTab(page, 'settings')
  await setSetting(page, 'float', '20000')
  expect((await saved(page, 'config')).dataVersion).toBe(3)
})

test('editing an offer saves its terms and fee and re-ranks it', async ({ page }) => {
  const { errors } = await boot(page)
  const f = await facts(page, 'Fixture Federal Credit Union')
  const edit = page.locator('#section-detail').getByRole('button', { name: 'Edit terms' })
  await edit.click()
  const dlg = dialog(page)
  // $15 a month, 1 free month, waived by an average $5,000 or 10 purchases a month.
  await dlg.locator('#eo_fee').fill('15')
  await dlg.getByRole('button', { name: 'Add another way' }).click()
  await dlg.locator('#eo_wv_amt_0').fill('5000')
  await dlg.locator('#eo_wv_kind_0').selectOption('average')
  await dlg.getByRole('button', { name: 'Add another way' }).click()
  await dlg.locator('#eo_wv_type_1').selectOption('purchases')
  await dlg.locator('#eo_wv_count_1').fill('10')
  // Months before the fee starts counts only once you say you won't meet the waiver.
  await expect(dlg.locator('.grace-row')).toHaveCSS('opacity', '0.4')
  await dlg.locator('#eo_expect').uncheck()
  await dlg.locator('#eo_grace').fill('1')
  await dlg.locator('#eo_keepopen').fill('180')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('Fixture Federal Credit Union saved')
  const kept = (await saved(page, 'offers')).find((o) => o.id === 'seed_test_01')
  expect(kept.keepOpenDays).toBe(180)
  expect(kept.fee).toEqual({ monthly: 15, graceMonths: 1, earlyCloseFee: null, earlyCloseDays: null, minutes: null,
    expectAvoid: false, avoid: [{ type: 'balance', amount: 5000, kind: 'average' }, { type: 'purchases', count: 10 }] })
  expect(kept.typedFields).toEqual(['fee.avoid', 'fee.expectAvoid', 'fee.graceMonths', 'fee.monthly', 'keepOpenDays'])
  // Open 180 days is 6 months, 5 with the fee; with the waiver off it's paid: $75.
  await expect(f).toContainText('$75')

  // A blank fee means "not on file"; the form opens with what was saved.
  await edit.click()
  await expect(dlg.locator('#eo_fee')).toHaveValue('15')
  await expect(dlg.locator('#eo_wv_kind_0')).toHaveValue('average')
  await expect(dlg.locator('#eo_expect')).not.toBeChecked()
  await dlg.locator('#eo_fee').fill('')
  await dlg.getByRole('button', { name: 'Remove this way' }).first().click()
  await dlg.getByRole('button', { name: 'Remove this way' }).first().click()
  await expect(dlg.locator('.wv-row')).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(f).toContainText(/Monthly fee\s*None/)
  expect(errors).toEqual([])
})

test("offers someone can't have fold away, and a business doesn't count for personal offers", async ({ page }) => {
  const config = read('config.json')
  config.people = ['Me', 'Sam', 'Business']
  const offers = read('offers.json')
  const base = offers.find((o) => o.id === 'seed_test_01')
  offers.push({ ...base, id: 'o_gone', institution: 'Gone Bank', monthsTillReopen: null, churnable: false })
  offers.push({ ...base, id: 'o_half', institution: 'Half Bank', monthsTillReopen: null, churnable: false })
  const accounts = read('accounts.json')
  const closed = accounts.find((a) => a.id === 'a_closed_1')
  const past = (id, institution, person, status) => ({ ...closed, id, offerId: null, institution, person, status, monthsTillReopen: null,
    dates: { plannedOpen: null, opened: '2025-01-10', firstDD: null, bonusPaidOut: '2025-04-01', closed: status === 'closed' ? '2025-06-01' : null, reopenAfter: null } })
  accounts.push(past('a_gone_me', 'Gone Bank', 'Me', 'closed'), past('a_gone_sam', 'Gone Bank', 'Sam', 'closed'))
  accounts.push(past('a_half_me', 'Half Bank', 'Me', 'closed'), past('a_half_sam', 'Half Bank', 'Sam', 'open'))
  const { errors } = await boot(page, {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/offers.json': JSON.stringify(offers),
    'bb_local_db/accounts.json': JSON.stringify(accounts),
  })
  await goTab(page, 'offers')
  // Each person is grouped on their own: Sam has Half Bank open, Me had one
  // with no reopen date. No line for Business.
  await expect(page.locator('[data-list="rank"] .item')).toHaveCount(4)
  const has = page.locator('[data-fold="g3"]'), had = page.locator('[data-fold="g4"]')
  await expect(has.locator('.item')).toHaveCount(1)
  await expect(has).toContainText('Half Bank')
  await expect(has).toContainText('Has one open')
  await expect(had.locator('.item')).toHaveCount(3)
  await expect(had.locator('.item', { hasText: 'Gone Bank' })).toHaveCount(2)
  await expect(had.locator('.item', { hasText: 'Half Bank' })).toContainText('Me')
  await expect(offerCard(page, 'Gone Bank', 'Business')).toHaveCount(0)
  // Neither is in the plan.
  const d = await openPlan(page)
  await expect(d.locator('.plan-item')).toHaveCount(4)
  await expect(d.locator('.plan-item', { hasText: /Gone Bank|Half Bank/ })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Reports times the work with the minutes in Settings', async ({ page }) => {
  // Three open accounts at 30 min to open, one closed at 30 to open + 30 to close:
  // 2.5 hours, shown to the nearest one.
  await boot(page)
  await goTab(page, 'reports')
  await expect(page.locator('#section-reports .facts')).toContainText('About 3 hours')
})

test('Reports follows a changed time to open', async ({ page }) => {
  // Opening takes an hour instead: 3 × 60 + 90 = 270 min.
  const config = read('config.json')
  config.ranking = { minutes: { open: 60 } }
  await boot(page, { 'bb_local_db/config.json': JSON.stringify(config) })
  await goTab(page, 'reports')
  await expect(page.locator('#section-reports .facts')).toContainText('About 5 hours')
})

// Move money out early (Isaiah, Dec 5): deposits and balances leave as soon as
// no term needs them. Testbank's $2,500 in deposits only has to cover its
// $1,500 balance, so $1,000 leaves as it lands and the rest after day 60:
// $1,500 held, $6 lost interest, two more transfers (120 minutes), $205/hr.
test('move money out early is a setting that parks less cash and is saved', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'settings')
  await expect(page.locator('#set_early')).not.toBeChecked()
  await setSetting(page, 'early', true)
  expect((await saved(page, 'config')).ranking.moveOutEarly).toBe(true)
  await goTab(page, 'offers')
  await expect(per(page, 'Testbank & Trust')).toHaveAttribute('title', '$205 an hour after tax')
  const f = await facts(page, 'Testbank & Trust')
  await expect(f).toContainText('$1,500, costing $6 in interest')
  await expect(f).toContainText('About 2 hr')
  expect(errors).toEqual([])
})

test('with move money out early on, a balance moved in only counts as float while it has to stay', async ({ page }) => {
  const offers = JSON.parse(fs.readFileSync(path.join(FIX, 'offers.json'), 'utf8'))
  const tb = offers.find((o) => o.id === 'seed_test_02')
  tb.directDepositTotal = 0
  tb.minBalance = 1500
  tb.minBalDays = 10
  const config = JSON.parse(fs.readFileSync(path.join(FIX, 'config.json'), 'utf8'))
  config.ranking = { moveOutEarly: true }
  await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers), 'bb_local_db/config.json': JSON.stringify(config) })
  // Held from opening to day 10, then gone: day 11 of the offer's float is $0.
  const f = await page.evaluate(async () => {
    const m = await import('/static/bank-bonus/rules.js')
    const st = await import('/static/bank-bonus/store.js')
    const o = st.offers.find((x) => x.id === 'seed_test_02')
    const r = m.rankOffer(o)
    const fl = m.offerFloat(r, [], '2026-12-01')
    return { mode: r.mode, d0: fl[0], d10: fl[10], d11: fl[11], len: fl.length }
  })
  expect(f.mode).toBe('sweep')
  expect(f.d0).toBe(1500)
  expect(f.d10).toBe(1500)
  expect(f.d11).toBe(0)
})
