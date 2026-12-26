const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, offerCard, openRow, accountPage } = require('./support/boot')

// Issue #14: deadlines worked out from each account's terms, a reopen date set
// when an account is closed, and per-person eligibility on Offers.
//
// Fixture terms: Openbank One opened 2026-07-29 with 90 days to meet the
// requirements (due 2026-10-27, unpaid); Second Savings opened 2026-08-13 with
// 60 days (due 2026-10-12, unpaid); Closed Cooperative (Sam) closed with
// reopenAfter 2026-11-01.

const FIX = path.join(__dirname, 'fixtures', 'db')
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'))
const accountsInStore = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/accounts.json') || '[]'))

async function bootAt(page, iso, seed) {
  await page.clock.setFixedTime(new Date(iso + 'T17:00:00Z'))
  await page.addInitScript(() => {
    window.__badge = null
    navigator.setAppBadge = (n) => { window.__badge = n; return Promise.resolve() }
    navigator.clearAppBadge = () => { window.__badge = 0; return Promise.resolve() }
  })
  return bootApp(page, seed ? { seed } : {})
}

test('Today lists requirement deadlines coming up and recently missed', async ({ page }) => {
  const { errors } = await bootAt(page, '2026-10-20')
  const soon = page.locator('[data-list="soon"] .item', { hasText: 'Openbank One' })
  await expect(soon).toContainText('Requirements due October 27')
  const missed = page.locator('[data-list="todo"] .item', { hasText: 'Second Savings' })
  await expect(missed).toContainText('Requirements were due October 12')
  await expect(missed.locator('.late')).toContainText('8 days')
  // Deadlines ahead or past are a heads-up: only the overdue planned open counts.
  await expect.poll(() => page.evaluate(() => window.__badge)).toBe(1)
  expect(errors).toEqual([])
})

test('a paid bonus or a deadline long past drops off Today', async ({ page }) => {
  await bootAt(page, '2026-12-15')
  // Openbank One's deadline is 49 days past: missed, not news any more.
  await expect(page.locator('#section-today')).not.toContainText('Requirements')
})

test('a bonus already paid drops its requirement deadline from Today', async ({ page }) => {
  const accounts = load('accounts.json')
  accounts.find((x) => x.id === 'a_open_1').dates.bonusPaidOut = '2026-10-15'
  await bootAt(page, '2026-10-20', { 'bb_local_db/accounts.json': JSON.stringify(accounts) })
  const today = page.locator('#section-today')
  await expect(today.locator('.item', { hasText: 'Second Savings' })).toContainText(/equirements/)
  await expect(today.locator('.item', { hasText: 'Openbank One' }).filter({ hasText: 'equirements' })).toHaveCount(0)
})

test('a closed account with terms but no saved reopen date gets its date from the terms', async ({ page }) => {
  const offers = load('offers.json')
  offers.push({ ...offers[0], id: 'o_coop', institution: 'Closed Cooperative', notes: '' })
  const accounts = load('accounts.json')
  const a = accounts.find((x) => x.id === 'a_closed_1')
  a.dates.reopenAfter = null // as imported: terms say 12 months from the 2025-10-02 payout
  await bootAt(page, '2026-09-01', {
    'bb_local_db/offers.json': JSON.stringify(offers),
    'bb_local_db/accounts.json': JSON.stringify(accounts),
  })
  await goTab(page, 'offers')
  await expect(page.locator('[data-fold="g2"] .item', { hasText: 'Closed Cooperative' })).toContainText('From October 2')
  await expect(page.locator('#section-today')).not.toContainText('Eligible to reopen')
})

test('emptying a filled-in reopen date keeps it empty', async ({ page }) => {
  const accounts = load('accounts.json')
  const a = accounts.find((x) => x.id === 'a_closed_1')
  a.reopenAutoFrom = a.dates.reopenAfter // the app filled it in
  await bootAt(page, '2026-11-25', { 'bb_local_db/accounts.json': JSON.stringify(accounts) })
  await accountPage(page, 'Closed Cooperative')
  // Dates sit on the Money tab and save as they change.
  await page.locator('#section-detail').getByRole('tab', { name: 'Money' }).click()
  await page.locator('#d_date_reopenAfter').fill('')
  await expect(page.locator('#d_saved')).toHaveText('Saved')
  const saved = (await accountsInStore(page)).find((x) => x.id === 'a_closed_1')
  expect(saved.dates.reopenAfter).toBeNull()
  expect(saved.reopenAutoOff).toBe(true)
})

test('an open account shows its deadlines', async ({ page }) => {
  const accounts = load('accounts.json')
  const a = accounts.find((x) => x.id === 'a_open_1')
  a.minBalDays = 60 // from first DD 2026-08-18
  await bootAt(page, '2026-10-01', { 'bb_local_db/accounts.json': JSON.stringify(accounts) })
  const d = await accountPage(page, 'Openbank One')
  await expect(d).toContainText('October 17')
  await expect(d).toContainText('October 27')
})

test('closing an account sets its reopen date from the terms', async ({ page }) => {
  const accounts = load('accounts.json')
  accounts.find((x) => x.id === 'a_paid_1').monthsTillReopen = 12 // paid 2026-06-29
  const { errors } = await bootAt(page, '2026-11-25', { 'bb_local_db/accounts.json': JSON.stringify(accounts) })
  // Open, it has none yet.
  await (await accountPage(page, 'Paid Out Bank')).getByRole('button', { name: 'Close account' }).click()
  await expect.poll(async () => (await accountsInStore(page)).find((x) => x.id === 'a_paid_1').status).toBe('closed')
  const saved = (await accountsInStore(page)).find((x) => x.id === 'a_paid_1')
  expect(saved.dates.closed).toBe('2026-11-25')
  expect(saved.dates.reopenAfter).toBe('2027-06-29')
  expect(errors).toEqual([])
})

test('a reopen date typed in by hand is kept', async ({ page }) => {
  const accounts = load('accounts.json')
  const a = accounts.find((x) => x.id === 'a_paid_1')
  a.monthsTillReopen = 12
  a.dates.reopenAfter = '2027-01-15' // set by hand, not from the terms
  await bootAt(page, '2026-11-25', { 'bb_local_db/accounts.json': JSON.stringify(accounts) })
  // Open, it has none yet.
  await (await accountPage(page, 'Paid Out Bank')).getByRole('button', { name: 'Close account' }).click()
  await expect.poll(async () => (await accountsInStore(page)).find((x) => x.id === 'a_paid_1').status).toBe('closed')
  expect((await accountsInStore(page)).find((x) => x.id === 'a_paid_1').dates.reopenAfter).toBe('2027-01-15')
})

// One person's line, wherever it's grouped, by the fold it sits in.
const inFold = (page, fold, bank, person) => page.locator(`[data-fold="${fold}"] .item`, { hasText: bank }).filter({ has: page.locator('.who', { hasText: person }) })

test('each person gets a line that says whether they can open it', async ({ page }) => {
  const offers = load('offers.json')
  const base = offers[0]
  offers.push(
    { ...base, id: 'o_coop', institution: 'Closed Cooperative', notes: '' },
    { ...base, id: 'o_paid', institution: 'Paid Out Bank, N.A.', notes: '' },
    { ...base, id: 'o_second', institution: 'Second Savings Bank', notes: '' }
  )
  const accounts = load('accounts.json')
  // Me had Second Savings once; nobody knows when it can be reopened.
  accounts.push({ ...accounts.find((x) => x.id === 'a_open_2'), id: 'a_old_me', person: 'Me', status: 'closed',
    dates: { plannedOpen: null, opened: '2024-01-10', firstDD: null, bonusPaidOut: '2024-03-01', closed: '2024-06-01', reopenAfter: null } })
  const { errors } = await bootAt(page, '2026-10-01', {
    'bb_local_db/offers.json': JSON.stringify(offers),
    'bb_local_db/accounts.json': JSON.stringify(accounts),
  })
  await goTab(page, 'offers')
  const rank = page.locator('[data-list="rank"]')
  await expect(rank.locator('.item', { hasText: 'Fixture Federal' })).toHaveCount(2)
  await expect(rank.locator('.item', { hasText: 'Closed Cooperative' })).toHaveCount(1)
  await expect(rank.locator('.item', { hasText: 'Closed Cooperative' }).locator('.who')).toHaveText('Me')
  await expect(inFold(page, 'g2', 'Closed Cooperative', 'Sam')).toContainText('From November 1')
  await expect(inFold(page, 'g3', 'Paid Out Bank', 'Me')).toContainText('Has one open')
  await expect(inFold(page, 'g3', 'Second Savings Bank', 'Sam')).toContainText('Has one open')
  await expect(inFold(page, 'g4', 'Second Savings Bank', 'Me')).toHaveCount(1)
  // Only someone who can open it now can press Open; the page says why not.
  const open = page.locator('#section-detail').getByRole('button', { name: 'Open', exact: true })
  await openRow(page, offerCard(page, 'Closed Cooperative', 'Me'))
  await expect(open).toBeEnabled()
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, 'Closed Cooperative', 'Sam'))
  await expect(open).toBeDisabled()
  await expect(d.locator('.d-note')).toHaveText('Sam can get it from November 1.')
  await goTab(page, 'offers')
  await openRow(page, offerCard(page, 'Second Savings Bank', 'Me'))
  await expect(d.locator('.d-note')).toContainText("Me had one before, and the terms on file don't say if it pays again.")
  expect(errors).toEqual([])
})

test('after the reopen date, a past account makes the person eligible again', async ({ page }) => {
  const offers = load('offers.json')
  offers.push({ ...offers[0], id: 'o_coop', institution: 'Closed Cooperative', notes: '' })
  await bootAt(page, '2026-11-25', { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await expect(page.locator('[data-list="rank"] .item', { hasText: 'Closed Cooperative' })).toHaveCount(2)
})

test('a newer account with no reopen rule outweighs an older reopen date', async ({ page }) => {
  const offers = load('offers.json')
  offers.push({ ...offers[0], id: 'o_coop', institution: 'Closed Cooperative', notes: '' })
  const accounts = load('accounts.json')
  const old = accounts.find((x) => x.id === 'a_closed_1') // reopen 2026-11-01
  accounts.push({ ...old, id: 'a_closed_2', monthsTillReopen: null,
    dates: { plannedOpen: null, opened: '2026-05-01', firstDD: null, bonusPaidOut: null, closed: '2026-11-10', reopenAfter: null } })
  await bootAt(page, '2026-11-25', {
    'bb_local_db/offers.json': JSON.stringify(offers),
    'bb_local_db/accounts.json': JSON.stringify(accounts),
  })
  await goTab(page, 'offers')
  await expect(inFold(page, 'g4', 'Closed Cooperative', 'Sam')).toHaveCount(1)
})

test('bank names match their short forms, but a bank and a credit union stay apart', async ({ page }) => {
  const offers = load('offers.json')
  const accounts = load('accounts.json')
  const open = accounts.find((x) => x.id === 'a_open_1')
  ;['Navy Federal', 'Alliant', 'Ally Bank', 'Citizens Bank'].forEach((name, i) =>
    accounts.push({ ...open, id: 'a_name_' + i, institution: name, offerId: null }))
  ;['Navy Federal Credit Union', 'Alliant Credit Union', 'Ally', 'Citizens FCU'].forEach((name, i) =>
    offers.push({ ...offers[0], id: 'o_name_' + i, institution: name, notes: '' }))
  await bootAt(page, '2026-11-25', {
    'bb_local_db/offers.json': JSON.stringify(offers),
    'bb_local_db/accounts.json': JSON.stringify(accounts),
  })
  await goTab(page, 'offers')
  await expect(inFold(page, 'g3', 'Navy Federal Credit Union', 'Me')).toHaveCount(1)
  await expect(inFold(page, 'g3', 'Alliant Credit Union', 'Me')).toHaveCount(1)
  await expect(inFold(page, 'g3', 'Citizens FCU', 'Me')).toHaveCount(0)
  await expect(offerCard(page, 'Citizens FCU', 'Me')).toHaveCount(1)
})

// The same bank under two names was offered to someone who already had it.
test('a bank goes by its other names too', async ({ page }) => {
  await bootAt(page, '2026-11-25')
  const same = await page.evaluate(async () => {
    const { bankMatch } = await import('/static/bank-bonus/rules.js')
    return [['Wells', 'Wells Fargo Bank'], ['ETrade', 'E*TRADE Savings (4% APY)'], ['Amex', 'American Express National Bank'], ['Citibank', 'Citi'],
      ['JPMorgan Chase', 'Chase'], ['5/3', 'Fifth Third Bank'], ['Chase', 'Citi'], ['Citizens Bank', 'Citizens FCU'], ['First Bank', 'First Citizens Bank']].map(([a, b]) => bankMatch(a, b))
  })
  expect(same).toEqual([true, true, true, true, true, true, false, false, false])
})
