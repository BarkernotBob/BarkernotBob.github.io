const { test, expect } = require('@playwright/test')
const { bootApp, goTab, accountPage, offerCard, openRow, dialog, row, saved, setSetting, fixture, VIEWPORTS } = require('./support/boot')

// What someone new to bank bonuses hit in the Dec 2026 walkthrough, and what
// the app must keep getting right for them.

const accounts = () => JSON.parse(fixture('accounts.json'))
const config = () => JSON.parse(fixture('config.json'))
async function boot(page, { at = '2026-12-12', accts, cfg, offers, ...rest } = {}) {
  await page.clock.setFixedTime(new Date(`${at}T17:00:00Z`))
  const seed = {}
  if (accts) seed['bb_local_db/accounts.json'] = JSON.stringify(accts)
  if (cfg) seed['bb_local_db/config.json'] = JSON.stringify(cfg)
  if (offers) seed['bb_local_db/offers.json'] = JSON.stringify(offers)
  return bootApp(page, { seed, ...rest })
}
const base = (over) => ({ ...accounts().find((a) => a.id === 'a_open_1'), offerId: null, bonus: 300, directDepositTotal: 1000, daysToCompleteReq: 90, reminders: [], ddPlan: [], tasks: {}, stepsDone: {}, ...over,
  dates: { plannedOpen: null, opened: null, firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null, ...(over.dates || {}) } })

test('planned deposits follow what the terms say about size and timing', async ({ page }) => {
  await boot(page, { cfg: { ...config(), paycheck: { amount: 700, firstDate: '2026-01-02', intervalDays: 14, ddClearDays: 21 } } })
  const plan = (over) => page.evaluate(async (o) => {
    const r = await import('./rules.js')
    return (r.planDepositsFor({ daysToCompleteReq: 90, ...o }, '2026-12-14', new Map(), true) || []).map((x) => [x.payrollDate, x.amount])
  }, over)
  // One deposit of $500 is never split in two.
  expect(await plan({ directDepositTotal: 500, additionalRequirements: 'One direct deposit of $500+' })).toEqual([['2027-01-15', 500]])
  // Two of $1,500 each don't fit a $700 paycheck, so there's no plan that breaks the terms.
  expect(await plan({ directDepositTotal: 3000, nbDeposits: 2, additionalRequirements: '2 direct deposits of $1,500+ each' })).toEqual([])
  // One in each of three months, not three in five weeks.
  const months = await plan({ directDepositTotal: 1500, nbDeposits: 3, additionalRequirements: 'Direct deposits of $500+ each month for 3 months' })
  expect(months.map((x) => x[1])).toEqual([500, 500, 500])
  expect(new Set(months.map((x) => x[0].slice(0, 7))).size).toBe(3)
  // All inside one statement cycle.
  const cycle = await plan({ directDepositTotal: 1300, additionalRequirements: '$1,300 in direct deposits in a single statement cycle' })
  expect(cycle).toHaveLength(2)
  // An average balance isn't a deposit size.
  expect(await page.evaluate(async () => (await import('./rules.js')).depositRule({ additionalRequirements: '$10,000 average balance across deposit accounts' }).min)).toBe(0)
})

test('approving an account plans its deposits, and What\'s ahead makes a calendar file', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))).getByRole('button', { name: 'Open', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Approved', exact: true }).click()
  await dialog(page).locator('#oc_opened').waitFor()
  for (const box of await dialog(page).locator('.oc-item input').all()) await box.check()
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  const a = (await saved(page, 'accounts')).find((x) => x.offerId === 'seed_test_02' && x.status === 'open')
  expect(a.ddPlan.reduce((s, x) => s + x.amount, 0)).toBe(2500)
  const [file] = await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('button', { name: "Add to my phone's calendar" }).click()])
  const ics = require('fs').readFileSync(await file.path(), 'utf8')
  expect(file.suggestedFilename()).toBe('bank-bonus-dates.ics')
  expect(ics).toMatch(/^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/)
  expect(ics).toContain(`DTSTART:${a.ddPlan[0].payrollDate.replace(/-/g, '')}T090000`)
  expect(ics).toContain('SUMMARY:Testbank & Trust: ')
  expect(errors).toEqual([])
})

test('Plan it for later adds a planned account with its deposits', async ({ page }) => {
  await boot(page)
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))).getByRole('button', { name: 'Open', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Not yet, plan it for later' }).click()
  await expect.poll(async () => (await saved(page, 'accounts')).filter((x) => x.offerId === 'seed_test_02' && x.person === 'Me').map((x) => x.status)).toContain('planned')
})

test('a closed account keeps no paycheck it never got, and closing has no date before the bonus', async ({ page }) => {
  await boot(page, { accts: [
    base({ id: 'gone', institution: 'Gone Bank', status: 'closed', dates: { opened: '2026-10-01', closed: '2026-12-10' }, ddPlan: [{ payrollDate: '2026-12-18', amount: 1000 }] }),
    base({ id: 'live', institution: 'Live Bank', dates: { opened: '2026-12-01' } })] })
  const out = await page.evaluate(async () => {
    const p = await import('./paycheck.js'), s = await import('./steps.js'), { accounts } = await import('./store.js')
    return { taken: p.allocatedOn('2026-12-18'), close: s.accountSteps(accounts[1]).find((x) => x.id === 'close').due }
  })
  expect(out).toEqual({ taken: 0, close: null })
})

test("an account with no bonus has nothing to do", async ({ page }) => {
  await boot(page, { accts: [base({ id: 'mine', institution: 'My Old Bank', bonus: 0, directDepositTotal: 0, dates: { opened: '2020-01-01' } })] })
  await expect(page.locator('[data-list="todo"] .item, [data-list="soon"] .item')).toHaveCount(0)
  await expect(await accountPage(page, 'My Old Bank')).toContainText("Nothing to do. It's here so the app doesn't suggest a bank you already have.")
})

test("a paycheck that hasn't come yet can't be ticked", async ({ page }) => {
  await boot(page, { accts: [base({ id: 'dd', institution: 'Later Bank', dates: { opened: '2026-12-01' }, ddPlan: [{ payrollDate: '2027-01-15', amount: 1000 }] })] })
  const d = await accountPage(page, 'Later Bank')
  await d.locator('.step-row[data-step="dd:2027-01-15"] .step-check').click()
  await expect(page.locator('.toast')).toContainText("isn't until January 15")
  expect((await saved(page, 'accounts'))[0].ddPlan[0].received).toBeFalsy()
})

test('the count of steps moves as one is ticked', async ({ page }) => {
  await boot(page, { accts: [base({ id: 's', institution: 'Step Bank', dates: { opened: '2026-12-01' } })] })
  const d = await accountPage(page, 'Step Bank'), sum = d.locator('.step-sum')
  const before = await sum.innerText()
  await d.getByRole('button', { name: 'Done: Turn on e-statements' }).click()
  await expect(sum).not.toHaveText(before)
})

test("Today and Reports count the same earnings", async ({ page }) => {
  await boot(page, { accts: [
    base({ id: 'p', institution: 'Paid Bank', status: 'closed', bonus: 200, dates: { opened: '2026-02-01', bonusPaidOut: '2026-05-01', closed: '2026-08-01' } }),
    base({ id: 'c', institution: 'Undated Bank', status: 'closed', bonus: 100, dates: { opened: '2026-02-01', closed: '2026-08-01' } })] })
  await expect(page.locator('#section-today')).toContainText('$300')
  await goTab(page, 'reports')
  await expect(page.locator('#section-reports .big3 .amt').first()).toHaveText('$300')
})

test('a blank name keeps the form open and marks the field', async ({ page }) => {
  await boot(page)
  await goTab(page, 'active')
  await page.locator('#section-active').getByRole('button', { name: /Add/ }).first().click()
  const n = (await saved(page, 'accounts')).length
  await dialog(page).locator('[data-mval]').first().click()
  await expect(dialog(page).locator('[required].missing')).toHaveCount(1)
  await expect(dialog(page)).toBeVisible()
  expect((await saved(page, 'accounts')).length).toBe(n)
})

test('one person sees no names; the first real paycheck replaces the example', async ({ page }) => {
  const cfg = { ...config(), people: ['Me'], paycheck: { ...config().paycheck, example: true, mostPct: 50 } }
  await boot(page, { cfg, accts: [base({ id: 'mine', institution: 'My Old Bank', bonus: 0, directDepositTotal: 0, dates: { opened: '2020-01-01' } })] })
  const card = page.locator('#section-today .gs-card')
  await expect(card.locator('.gs-step.step-done')).toHaveCount(1)
  await expect(page.locator('#section-today')).toContainText('Example paycheck')
  await expect(page.locator('#section-today .stub-head button.amt')).toHaveText('$2,000')
  await page.locator('#section-today .stub-head button.amt').click()
  const set = page.locator('#section-settings')
  await expect(set).toContainText('This is an example. Put in your own take-home pay and a day you get paid.')
  await expect(page.locator('#set_most')).toHaveValue('50')
  await page.locator('#pa_amount').fill('1400')
  await page.locator('#pa_from').fill('2026-12-12')
  await set.getByRole('button', { name: 'Add', exact: true }).first().click()
  await expect.poll(async () => (await saved(page, 'config')).paycheck.example).toBeUndefined()
  expect((await saved(page, 'config')).paycheck.amounts.map((x) => x.amount)).toEqual([1400])
  await goTab(page, 'today')
  await expect(card.locator('.gs-step.step-done')).toHaveCount(2)
  await goTab(page, 'offers')
  await expect(page.locator('#section-offers .item .who:visible')).toHaveCount(0)
})

test('the message goes when you scroll away', async ({ page }) => {
  await boot(page, { viewport: VIEWPORTS.mobile })
  await goTab(page, 'settings')
  await setSetting(page, 'tax', '20')
  await expect(page.locator('.toast.show')).toBeVisible()
  await page.mouse.move(200, 300)
  await page.mouse.wheel(0, 300)
  await expect(page.locator('.toast.show')).toHaveCount(0)
})

test('undoing an opened account goes back to a list, not a page for something gone', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))).getByRole('button', { name: 'Open', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Not yet, plan it for later' }).click()
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await saved(page, 'accounts')).some((x) => x.offerId === 'seed_test_02')).toBe(false)
  await expect(page.locator('.section.active')).not.toContainText('deleted')
  expect(errors).toEqual([])
})

test("an account's own dates are on the calendar", async ({ page }) => {
  await boot(page, { accts: [base({ id: 'cal', institution: 'Dated Bank', daysToCompleteReq: 20, dates: { opened: '2026-12-01' } })] })
  await goTab(page, 'calendar')
  const day = page.locator('[data-a1="2026-12-21"]').first()
  await day.click()
  await expect(dialog(page).locator('.cal-day-evs')).toContainText('Dated Bank')
})
