const path = require('path')
const { test, expect } = require('@playwright/test')
const { bootApp, bootSynced, accountPage, dialog, fixture, saved } = require('./support/boot')

// The account page: a summary and the main buttons on top, then To do, Money
// and Terms. Fields save as they change, rare actions sit in More, and nothing
// asks first when Undo will do.

const NEW = {
  id: 'a_new', institution: 'Newday Bank', person: 'Me', status: 'open',
  bonus: 300, referralValue: 0, directDepositTotal: 1000, nbDeposits: 2,
  minBalance: 0, minBalDays: null, daysToCompleteReq: 60, keepOpenDays: 90, monthsTillReopen: 24,
  reopenRule: 'wait', reopenFrom: 'closed', bonusTiming: 'Within 60 days',
  additionalRequirements: 'Make 3 debit card purchases',
  fee: { monthly: 5, graceMonths: 0, avoid: [{ type: 'deposit', kind: 'total', amount: 500 }], earlyCloseFee: 25, earlyCloseDays: 180 },
  dates: { plannedOpen: '2026-12-01', opened: '2026-12-01', firstDD: '2026-12-04', bonusPaidOut: null, closed: null, reopenAfter: null },
  tasks: {}, reminders: [{ id: 'r1', date: '2026-12-20', note: 'Ask about the fee waiver', done: false }],
  ddPlan: [{ payrollDate: '2026-12-04', amount: 500, received: '2026-12-04' }, { payrollDate: '2026-12-18', amount: 500, auto: true }],
}

async function boot(page, over = {}, seed = {}) {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const accounts = JSON.parse(fixture('accounts.json'))
  accounts.push({ ...JSON.parse(JSON.stringify(NEW)), ...over })
  const { errors } = await bootApp(page, { seed: { 'bb_local_db/accounts.json': JSON.stringify(accounts), ...seed } })
  return { errors, d: await accountPage(page, 'Newday Bank') }
}
const mine = async (page) => (await saved(page, 'accounts')).find((a) => a.id === 'a_new')
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, 'screenshots', name), fullPage: true })
const undo = (page) => page.locator('.toast').getByRole('button', { name: 'Undo' }).click()

test('it opens on To do, with the summary and the main buttons on top', async ({ page }) => {
  const { errors, d } = await boot(page)
  await expect(d.locator('.d-amt')).toHaveText('$300')
  await expect(d).toContainText('Opened December 1')
  const sum = d.locator('#d_summary')
  await expect(sum).toContainText('$500 of $1,000 in direct deposit')
  await expect(sum).toContainText('by January 30')
  await expect(sum.locator('.prog')).toHaveAttribute('aria-valuenow', '500')
  await expect(sum).toContainText('Bonus due by March 1')
  await expect(sum).toContainText('Keep it open until then')
  await expect(d.getByRole('button', { name: 'Money is out', exact: true })).toBeVisible()
  await expect(d.getByRole('button', { name: 'I closed it' })).toBeVisible()
  // No Save button: fields save as they change.
  await expect(d.getByRole('button', { name: /^Save/ })).toHaveCount(0)
  await expect(d.getByRole('tab', { name: 'To do' })).toHaveAttribute('aria-selected', 'true')
  await expect(d.locator('[data-fold="steps"] summary')).toHaveText(/^Done\d+$/)
  await expect(d.locator('.reminder-item')).toContainText('Ask about the fee waiver')
  await shot(page, 'account-todo.png')
  expect(errors, errors.join('\n')).toEqual([])
})

test('Money shows deposits and dates; a date saves as it changes', async ({ page }) => {
  const { errors, d } = await boot(page)
  await d.getByRole('tab', { name: 'Money' }).click()
  await expect(d.locator('.reminder-item')).toHaveText([/December 4Landed\s*\$500/, /December 18Planned for you\s*\$500/])
  await d.locator('#d_date_firstDD').fill('2026-12-05')
  await expect(d.locator('#d_saved')).toHaveText('Saved')
  expect((await mine(page)).dates.firstDD).toBe('2026-12-05')
  await shot(page, 'account-money.png')
  // A deposit goes at once, and Undo brings it back.
  await d.getByRole('button', { name: 'Remove the December 18 deposit' }).click()
  await expect(d.locator('.reminder-item')).toHaveCount(1)
  await undo(page)
  await expect(d.locator('.reminder-item')).toHaveCount(2)
  expect((await mine(page)).ddPlan).toHaveLength(2)
  expect(errors, errors.join('\n')).toEqual([])
})

test('Terms read as plain facts; Edit terms saves each field as it changes', async ({ page }) => {
  const { errors, d } = await boot(page)
  await d.getByRole('tab', { name: 'Terms' }).click()
  const facts = d.locator('.facts')
  await expect(facts).toContainText('2 direct deposits totaling $1,000. Make 3 debit card purchases')
  await expect(facts).toContainText('$5 a month. To skip it: $500 deposit a month')
  await expect(facts).toContainText('$25 if closed before May 30')
  await expect(facts).toContainText('24 months after closing')
  await expect(facts).toContainText('Within 60 days')
  await shot(page, 'account-terms.png')
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).locator('#d_bonus').fill('350')
  await dialog(page).locator('#d_bonus').blur()
  await expect.poll(async () => (await mine(page)).bonus).toBe(350)
  // One still being typed when it closes is saved too.
  await dialog(page).locator('#d_minBalance').fill('250')
  await dialog(page).getByRole('button', { name: 'Done' }).click()
  await expect.poll(async () => (await mine(page)).minBalance).toBe(250)
  await expect(d.locator('.d-amt')).toHaveText('$350')
  await d.locator('#d_notes').fill('Called about the waiver')
  await d.locator('#d_notes').blur()
  await expect.poll(async () => (await mine(page)).notes).toBe('Called about the waiver')
  expect(errors, errors.join('\n')).toEqual([])
})

test("an account shows the offer's research apart from your notes", async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json')), offer = offers[0]
  offer.notes = 'Read on a deals site in July.'
  const { d } = await boot(page, { offerId: offer.id, notes: offer.notes }, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await d.getByRole('tab', { name: 'Terms' }).click()
  // Older accounts carry a copy of the research. That isn't his note.
  await expect(d.locator('#d_notes')).toHaveValue('')
  await d.locator('[data-fold="research"] summary').click()
  await expect(d.locator('[data-fold="research"] .prose')).toHaveText(offer.notes)
})

test('More holds the rare actions; Money is out is recorded and can be undone', async ({ page }) => {
  const { errors, d } = await boot(page)
  await d.getByRole('button', { name: 'More', exact: true }).click()
  await expect(dialog(page).locator('.pick button')).toHaveText(['Edit terms', "Change what's ahead", 'Move back to Offers', 'Delete this account'])
  await dialog(page).locator('.modal-x').click()
  await d.getByRole('button', { name: 'Money is out', exact: true }).click()
  await expect.poll(async () => (await mine(page)).stepsDone).toEqual({ moveOut: '2026-12-12' })
  await expect(d.getByRole('button', { name: 'Money is out', exact: true })).toBeDisabled()
  // Closing is then just closing.
  await expect(d.locator('.step-row[data-step="close"] .step-label')).toHaveText('Turn off the direct deposit, then close the account')
  await undo(page)
  await expect.poll(async () => (await mine(page)).stepsDone || {}).toEqual({})
  expect(errors, errors.join('\n')).toEqual([])
})

test('a reminder can be added, and only deleting the account asks first', async ({ page }) => {
  const { errors, d } = await boot(page)
  await d.getByRole('button', { name: 'Add', exact: true }).click()
  await dialog(page).locator('#d_new_rem_note').fill('Call the branch')
  await dialog(page).locator('#d_new_rem_date').fill('2026-12-15')
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click()
  await expect(d.locator('.reminder-item').first()).toContainText('Call the branch')
  expect((await mine(page)).reminders).toHaveLength(2)
  await d.getByRole('button', { name: 'More', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Delete this account' }).click()
  await expect(dialog(page)).toContainText('Delete Newday Bank and everything tracked on it?')
  await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(() => mine(page)).toBeUndefined()
  expect(errors, errors.join('\n')).toEqual([])
})

test('Close account leaves at once; a failed save is sent again by itself', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const { mock } = await bootSynced(page)
  const d = await accountPage(page, 'Openbank One')
  // The next save fails, after a pause, so the page must leave before it answers.
  mock.armContentsPutFailure(500, 1500)
  await d.getByRole('button', { name: 'I closed it' }).click()
  await dialog(page).getByRole('button', { name: 'I closed it' }).click()
  await expect(page.locator('#section-active')).toBeVisible({ timeout: 1000 })
  await expect(page.locator('.toast')).toContainText('Openbank One marked closed', { timeout: 1000 })
  await expect.poll(() => JSON.parse(mock.readFile('db/accounts.json')).find((a) => a.institution === 'Openbank One').status, { timeout: 8000 }).toBe('closed')
})

test('closing early says what it may cost', async ({ page }) => {
  const { d } = await boot(page)
  await d.getByRole('button', { name: 'I closed it' }).click()
  // It asks before anything is recorded, and Keep it open leaves it alone.
  await expect(dialog(page).locator('h2')).toHaveText('Closed already?')
  await expect(dialog(page)).toContainText('$25')
  await dialog(page).getByRole('button', { name: 'Keep it open' }).click()
  expect((await mine(page)).status).toBe('open')
  await d.getByRole('button', { name: 'I closed it' }).click()
  await dialog(page).getByRole('button', { name: 'I closed it' }).click()
  await expect(page.locator('.toast')).toContainText('Newday Bank marked closed')
  await undo(page)
  expect((await mine(page)).status).toBe('open')
  expect((await mine(page)).dates.closed).toBeNull()
})
