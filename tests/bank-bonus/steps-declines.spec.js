const { test, expect } = require('@playwright/test')
const { bootApp, goTab, fixture } = require('./support/boot')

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
  const card = page.locator('#section-today .card').filter({ has: page.locator('.card-header', { hasText: /^Steps$/ }) })
  // The opening checklist (Dec 5) and the balance, due by the hold's start.
  await expect(card.locator('.list-item:not(.step-soon)')).toHaveCount(6)
  await expect(card).toContainText('Set up direct deposit with payroll')
  await expect(card).toContainText('Move in $500 for the minimum balance')
  await expect(card).toContainText('Link your main bank account')
  await expect(card).toContainText('Turn on e-statements')
  await expect(card).toContainText('Enter all notes and terms')
  await expect(card).toContainText('Set the reminders you need')
  // Alerts were already ticked on the old checklist, so they count as done.
  await expect(card).not.toContainText('Turn on alerts')
  // Debit purchases come up a week after opening, then weekly until done.
  const soon = card.locator('.step-soon')
  await expect(soon).toHaveCount(2)
  await expect(soon.nth(0)).toContainText('Make 3 debit card purchases')
  await expect(soon.nth(1)).toContainText('Check the $1,000 deposit landed')

  await card.locator('.list-item', { hasText: 'Link your main bank account' }).getByRole('button', { name: 'Done' }).click()
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').stepsDone).toEqual({ hub: '2026-12-12' })
  expect(errors, errors.join('\n')).toEqual([])
})

test('the account page shows its steps; DD method, purchases and undo are saved', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'active')
  await page.locator('#section-active .card', { hasText: 'Newday Bank' }).click()
  const steps = page.locator('#section-detail .steps-card')
  await expect(steps.locator('.step-row')).toHaveCount(13)
  // Leaving the money in until closing folds the transfer out into closing.
  await expect(steps.locator('.step-row[data-step="close"]')).toContainText('Transfer money to your main bank account, then close the account by 03/08/27')
  await expect(steps.locator('.step-row[data-step="close"]')).toContainText('about 45 min')

  await steps.locator('select[data-change="setDDMethod"]').selectOption('switch')
  await expect(steps).toContainText('Switch your direct deposit to this account')
  await expect(steps).toContainText('Deposits can start the next payday.')
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').ddMethod).toBe('switch')

  await expect(steps.locator('.step-row[data-step="purchases"]')).toContainText('0 of 3 made')
  await steps.locator('.step-row[data-step="purchases"]').getByRole('button', { name: 'Add a purchase' }).click()
  await expect(steps.locator('.step-row[data-step="purchases"]')).toContainText('1 of 3 made')
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').purchasesMade).toBe(1)

  const est = steps.locator('.step-row[data-step="estatements"]')
  await est.getByRole('button', { name: 'Done: Turn on e-statements' }).click()
  // Finished steps fold under "N done".
  await steps.locator('.steps-done summary').click()
  await expect(est).toContainText('done 12/12/26')
  await est.getByRole('button', { name: 'Undo: Turn on e-statements' }).click()
  await expect(est.getByRole('button', { name: 'Done: Turn on e-statements' })).toBeVisible()
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').stepsDone).toEqual({})
  expect(errors, errors.join('\n')).toEqual([])
})

test('a declined application keeps its reason and a retry date', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'planned')
  await page.locator('#section-planned .card', { hasText: 'Planned Provident' }).locator('.card-title').click()
  await page.locator('#section-detail').getByRole('button', { name: 'Declined' }).click()
  await page.locator('.modal-ov').getByRole('button', { name: /ChexSystems/ }).click()
  await expect(page.locator('.toast').last()).toContainText('Planned Provident declined; try again from 06/12/27')
  const a = (await stored(page)).find((x) => x.id === 'a_planned_1')
  expect(a.status).toBe('declined')
  expect(a.declineReason).toBe('chex')
  expect(a.dates.declined).toBe('2026-12-12')
  expect(a.dates.reopenAfter).toBe('2027-06-12')
  await expect(page.locator('#section-detail .decline-card')).toContainText('ChexSystems report, or too many recent accounts')

  await goTab(page, 'active')
  await page.locator('#section-active').getByRole('button', { name: 'Declined' }).click()
  const card = page.locator('#section-active .card', { hasText: 'Planned Provident' })
  await expect(card).toContainText('06/12/27')
  expect(errors, errors.join('\n')).toEqual([])
})

test("an account made from the plan keeps the offer's bank page", async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers.forEach((o) => { o.source = { ...(o.source || {}), bank: 'https://bank.example/' + o.id } })
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  const first = page.locator('.modal-card .plan-item').first()
  const name = (await first.locator('.plan-when').innerText()).split(' · ')[1].replace(/ \(.*\)$/, '')
  await first.getByRole('button', { name: 'Accept' }).click()
  await page.locator('.modal-ov').getByRole('button', { name: 'Close', exact: true }).click()
  const acc = (await stored(page)).find((a) => a.institution === name && a.status === 'planned' && a.offerId)
  expect(acc.source.bank).toBe('https://bank.example/' + acc.offerId)
  await goTab(page, 'planned')
  await page.locator('#section-planned .card', { hasText: name }).first().locator('.card-title').click()
  await expect(page.locator('#section-detail .detail-bank-link')).toHaveAttribute('href', 'https://bank.example/' + acc.offerId)
  expect(errors, errors.join('\n')).toEqual([])
})

// His ask (Dec 4): track when each offer's terms were last checked, so the
// weekly run can recheck the top offers not checked in two months.
test('offers show when their terms were checked, and Confirm in Edit records it', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers[0].checked = '2026-11-01'
  delete offers[1].checked
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  const fresh = page.locator('#section-offers .offer-card', { hasText: offers[0].institution }).first()
  await expect(fresh.locator('.rank-checked')).toHaveText('Terms checked 11/01/26')
  const stale = page.locator('#section-offers .offer-card', { hasText: offers[1].institution }).first()
  await expect(stale.locator('.rank-checked')).toHaveText('Terms not checked yet · due for a recheck')
  await stale.locator('.card-title').click()
  await page.locator('.modal-ov').getByRole('button', { name: 'Confirm' }).click()
  await expect(stale.locator('.rank-checked')).toHaveText('Terms checked 12/12/26')
  await expect.poll(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/offers.json'))))[1].checked).toBe('2026-12-12')
  expect(errors, errors.join('\n')).toEqual([])
})
