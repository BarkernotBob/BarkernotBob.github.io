const path = require('path')
const { test, expect } = require('@playwright/test')
const { bootApp, bootSynced, goTab, fixture } = require('./support/boot')

// The account page as Isaiah's whiteboard mockup has it (Dec 6): a summary, Transfer
// money and Close account on top, then To do / Money / Terms. To do opens
// first, terms are read-only until Edit, rare actions sit in More, fields save
// as they change, and Close account leaves at once with the save behind it.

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

function seed() {
  const accounts = JSON.parse(fixture('accounts.json'))
  accounts.push(JSON.parse(JSON.stringify(NEW)))
  return { 'bb_local_db/accounts.json': JSON.stringify(accounts) }
}
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/accounts.json')))
async function openNewday(page) {
  await goTab(page, 'active')
  await page.locator('#section-active .card', { hasText: 'Newday Bank' }).locator('.card-title').click()
  return page.locator('#section-detail')
}

test('the account page opens on To do with the summary and the two main buttons', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const { errors } = await bootApp(page, { seed: seed() })
  const d = await openNewday(page)
  await expect(d.locator('.acct-name')).toHaveText('Newday Bank')
  await expect(d.locator('.acct-sub')).toContainText('Me · opened 12/01/26')
  const sum = d.locator('#d_summary')
  await expect(sum).toContainText('$300 bonus')
  await expect(sum).toContainText('$500 of $1,000 · by 01/30/27')
  await expect(sum).toContainText('Close from')
  await expect(d.getByRole('button', { name: 'Transfer money', exact: true })).toBeVisible()
  await expect(d.getByRole('button', { name: 'Close account' })).toBeVisible()
  // No Save button: fields save as they change.
  await expect(d.getByRole('button', { name: /^Save/ })).toHaveCount(0)
  await expect(d.getByRole('tab', { name: 'To do' })).toHaveAttribute('aria-selected', 'true')
  await expect(d.locator('.todo-list .acct-sec')).toHaveText('Next up')
  await expect(d.locator('.steps-done summary')).toHaveText(/^\d+ done$/)
  await expect(d.locator('.reminder-item')).toContainText('Ask about the fee waiver')
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'account-todo.png'), fullPage: true })
  expect(errors, errors.join('\n')).toEqual([])
})

test('Money shows deposits, fees and dates; a date saves as it changes', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const { errors } = await bootApp(page, { seed: seed() })
  const d = await openNewday(page)
  await d.getByRole('tab', { name: 'Money' }).click()
  await expect(d.locator('.dd-card')).toContainText('$500 · landed')
  await expect(d.locator('.dd-card')).toContainText('$500 · suggested')
  await expect(d).toContainText('$5 a month, waived by $500 deposit a month')
  await expect(d).toContainText('$25 until 05/30/27')
  await d.locator('#d_date_firstDD').fill('2026-12-05')
  await expect(d.locator('#d_saved')).toHaveText('· Saved')
  expect((await stored(page)).find((a) => a.id === 'a_new').dates.firstDD).toBe('2026-12-05')
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'account-money.png'), fullPage: true })
  expect(errors, errors.join('\n')).toEqual([])
})

test('Terms are read-only until Edit, and an edit saves on its own', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const { errors } = await bootApp(page, { seed: seed() })
  const d = await openNewday(page)
  await d.getByRole('tab', { name: 'Terms' }).click()
  await expect(d.locator('.acct-lock')).toContainText('Set when you opened it on 12/01/26')
  await expect(d.locator('#d_bonus')).toHaveCount(0)
  const terms = d.locator('.terms-list')
  await expect(terms).toContainText('$1,000 over 2 deposits in 60 days')
  await expect(terms).toContainText('Debit purchases3')
  await expect(terms).toContainText('24 months after closing')
  await expect(terms).toContainText('Within 60 days')
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'account-terms.png'), fullPage: true })
  await d.getByRole('button', { name: 'Edit', exact: true }).click()
  await d.locator('#d_bonus').fill('350')
  await d.locator('#d_bonus').blur()
  await expect(d.locator('#d_saved')).toHaveText('· Saved')
  expect((await stored(page)).find((a) => a.id === 'a_new').bonus).toBe(350)
  await expect(d.locator('#d_summary')).toContainText('$350 bonus')
  await d.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(terms).toContainText('$350')
  // Notes are always open to type in.
  await d.locator('#d_notes').fill('Called about the waiver')
  await d.locator('#d_notes').blur()
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').notes).toBe('Called about the waiver')
  expect(errors, errors.join('\n')).toEqual([])
})

test('More holds the rare actions; Transfer money records the money as moved', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const { errors } = await bootApp(page, { seed: seed() })
  const d = await openNewday(page)
  await d.getByRole('button', { name: 'More', exact: true }).click()
  const sheet = page.locator('.modal-ov:not([data-closing]) .more-sheet')
  await expect(sheet.getByRole('button')).toHaveText(['Edit terms', 'Change step dates', 'Move back to Offers', 'Delete this account'])
  await page.locator('.modal-ov:not([data-closing]) .modal-x').click()

  await d.getByRole('button', { name: 'Transfer money', exact: true }).click()
  await expect.poll(async () => (await stored(page)).find((a) => a.id === 'a_new').stepsDone).toEqual({ moveOut: '2026-12-12' })
  await expect(d.locator('.acct-moved')).toHaveText('Money moved 12/12/26')
  // Closing is then just closing.
  await expect(d.locator('.step-row[data-step="close"] .step-label')).toHaveText('Close the account')
  expect(errors, errors.join('\n')).toEqual([])
})

test('Close account leaves at once; a failed save offers Retry and the retry lands', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const { mock } = await bootSynced(page)
  await goTab(page, 'active')
  await page.locator('#section-active .card', { hasText: 'Openbank One' }).locator('.card-title').click()
  // The next save fails, after a pause, so the page must leave before it answers.
  mock.armContentsPutFailure(500, 1500)
  await page.locator('#section-detail').getByRole('button', { name: 'Close account' }).click()
  await page.locator('.modal-ov').getByRole('button', { name: 'Close account' }).click()
  await expect(page.locator('#section-active')).toBeVisible({ timeout: 1000 })
  await expect(page.locator('.toast')).toContainText('Openbank One closed', { timeout: 1000 })
  const retry = page.locator('.toast .toast-btn')
  await expect(page.locator('.toast')).toContainText("Openbank One wasn't saved as closed")
  await retry.click()
  await expect.poll(() => JSON.parse(mock.readFile('db/accounts.json')).find((a) => a.institution === 'Openbank One').status).toBe('closed')
})
