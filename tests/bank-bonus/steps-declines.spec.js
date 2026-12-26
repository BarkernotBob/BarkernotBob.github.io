const { test, expect } = require('@playwright/test')
const { bootApp, goTab, accountPage, dialog, offerCard, openRow, row, fixture } = require('./support/boot')

// Isaiah, Dec 4: each account gets its steps from its own terms (setup, each
// deposit to check, purchases, money in and out, the bonus, closing), they show
// on Today, a declined application keeps its reason and a retry date, and an
// account made from the plan keeps the offer's bank page.

const NEW = {
  id: 'a_new', institution: 'Newday Bank', person: 'Me', status: 'open',
  bonus: 300, referralValue: 0, directDepositTotal: 1000, nbDeposits: 1,
  minBalance: 500, minBalDays: 60, daysToCompleteReq: 60, keepOpenDays: 90, monthsTillReopen: 24,
  additionalRequirements: 'Make 3 debit card purchases',
  dates: { plannedOpen: '2026-12-07', opened: '2026-12-08', firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null },
  tasks: { estatements: false, alerts: true, ddSetup: false },
  reminders: [],
  ddPlan: [{ payrollDate: '2026-12-18', amount: 1000, auto: true }],
}

async function boot(page, extra = {}) {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const accounts = JSON.parse(fixture('accounts.json'))
  accounts.push(JSON.parse(JSON.stringify(NEW)))
  return bootApp(page, { seed: { 'bb_local_db/accounts.json': JSON.stringify(accounts), ...extra } })
}
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/accounts.json')))

test('Today lists the steps due, and Done records them', async ({ page }) => {
  const { errors } = await boot(page)
  const mine = (list) => page.locator(`[data-list="${list}"] .item`, { hasText: 'Newday Bank' })
  // The opening checklist is one line; the balance is due by the hold's start.
  await expect(mine('todo')).toHaveCount(2)
  await expect(mine('todo').filter({ hasText: 'opening steps left' })).toHaveCount(1)
  const fund = mine('todo').filter({ hasText: 'Move in $500 for the minimum balance' })
  // Debit purchases come up a week after opening, then weekly until done.
  await expect(mine('soon')).toHaveCount(2)
  await expect(mine('soon').nth(0)).toContainText('Make 3 debit card purchases')
  await expect(mine('soon').nth(1)).toContainText('Check that $1,000 of your December 18 paycheck landed')
  await fund.getByRole('button', { name: 'Done' }).click()
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').stepsDone).toEqual({ fund: '2026-12-12' })
  expect(errors, errors.join('\n')).toEqual([])
})

test('the account page shows its steps; DD method, purchases and undo are saved', async ({ page }) => {
  const { errors } = await boot(page)
  const d = await accountPage(page, 'Newday Bank')
  const steps = d.locator('.todo-list'), step = (id) => steps.locator(`.step-row[data-step="${id}"]`)
  await expect(steps.locator('.step-row')).toHaveCount(13)
  // Leaving the money in until closing folds the transfer out into closing.
  await expect(step('close')).toContainText('Turn off the direct deposit, move your money out, then close the account')
  await expect(step('close')).toContainText('Once the bonus is in, about 45 min')

  await steps.locator('select[data-change="setDDMethod"]').selectOption('switch')
  await expect(steps).toContainText('Switch your direct deposit to this account')
  await expect(steps).toContainText('Deposits can start the next payday.')
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').ddMethod).toBe('switch')

  await expect(step('purchases')).toContainText('0 of 3 made')
  await step('purchases').getByRole('button', { name: 'Add a purchase' }).click()
  await expect(step('purchases')).toContainText('1 of 3 made')
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').purchasesMade).toBe(1)

  // A tick fills in place; tapping it again takes it back.
  await step('estatements').getByRole('button', { name: 'Done: Turn on e-statements' }).click()
  await expect(step('estatements')).toContainText('Done today')
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').stepsDone.estatements).toBe('2026-12-12')
  await step('estatements').locator('.step-check').click()
  await expect.poll(async () => 'estatements' in ((await stored(page)).find((a) => a.id === 'a_new').stepsDone || {})).toBe(false)
  await expect(step('estatements')).not.toHaveClass(/step-done/)
  expect(errors, errors.join('\n')).toEqual([])
})

test('a declined application keeps its reason and a retry date', async ({ page }) => {
  const { errors } = await boot(page)
  const d = await accountPage(page, 'Planned Provident')
  await d.getByRole('button', { name: 'Open account' }).click()
  await dialog(page).getByRole('button', { name: 'Declined' }).click()
  await dialog(page).getByRole('button', { name: /ChexSystems/ }).click()
  await expect(page.locator('.toast')).toContainText('Planned Provident declined. Try again from June 12')
  const a = (await stored(page)).find((x) => x.id === 'a_planned_1')
  expect(a.status).toBe('declined')
  expect(a.declineReason).toBe('chex')
  expect(a.dates.declined).toBe('2026-12-12')
  expect(a.dates.reopenAfter).toBe('2027-06-12')
  await expect(d.locator('.d-note')).toContainText('ChexSystems report, or too many recent accounts')
  await goTab(page, 'active')
  await page.locator('[data-fold="declined"] summary').click()
  await expect(row(page, 'active', 'Planned Provident')).toContainText('Try again from June 12')
  // It can be taken back.
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('[data-list="planned"]')).toContainText('Planned Provident')
  expect((await stored(page)).find((x) => x.id === 'a_planned_1').dates.declined).toBeUndefined()
  expect(errors, errors.join('\n')).toEqual([])
})

test("an account made from the plan keeps the offer's bank page", async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers.forEach((o) => { o.source = { ...(o.source || {}), bank: 'https://bank.example/' + o.id } })
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await page.locator('.plan-strip').click()
  await page.locator('.plan-item').first().getByRole('button', { name: 'Accept' }).click()
  const find = async () => (await stored(page)).find((a) => a.status === 'planned' && a.offerId)
  await expect.poll(find).toBeTruthy()
  const acc = await find()
  expect(acc.source.bank).toBe('https://bank.example/' + acc.offerId)
  const d = await accountPage(page, acc.institution, acc.person)
  await d.getByRole('tab', { name: 'Terms' }).click()
  await expect(d.locator('.facts a')).toHaveAttribute('href', 'https://bank.example/' + acc.offerId)
  expect(errors, errors.join('\n')).toEqual([])
})

// His ask (Dec 4): track when each offer's terms were last checked, so the
// weekly run can recheck the top offers not checked in two months.
test('an offer shows when its terms were checked, and saving in Edit terms records it', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers[0].checked = '2026-11-01'
  delete offers[1].checked
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, offers[0].institution, 'Me'))
  await expect(d.locator('.facts')).toContainText('Terms checkedNovember 1')
  await goTab(page, 'offers')
  await openRow(page, offerCard(page, offers[1].institution, 'Me'))
  await expect(d.locator('.facts')).toContainText('Terms checkedNot yet')
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(d.locator('.facts')).toContainText('Terms checkedDecember 12')
  await expect.poll(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/offers.json'))))[1].checked).toBe('2026-12-12')
  expect(errors, errors.join('\n')).toEqual([])
})

// Dec 26: banks write "20+ debit card purchases", and the plus sign hid the
// step, so an account that needed 20 purchases never said so.
test('"20+ purchases" counts as 20, and money amounts are never read as a count', async ({ page }) => {
  await bootApp(page)
  const counts = await page.evaluate(async () => {
    const { bonusPurchases } = await import('/static/bank-bonus/rules.js')
    return ['2+ direct deposits totaling $2,000+ and 20+ qualifying debit card purchases', '30 debit card transactions', '$500+ qualifying debit purchases', '$1,000+ in purchases']
      .map((t) => bonusPurchases({ additionalRequirements: t }).count)
  })
  expect(counts).toEqual([20, 30, 0, 0])
})
