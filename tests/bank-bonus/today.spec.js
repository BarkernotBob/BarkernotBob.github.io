const { test, expect } = require('@playwright/test')
const path = require('path')
const { bootApp, bootSynced, fixture, saved, dialog } = require('./support/boot')

// Issue #12: anything whose date has passed stays on Today, marked overdue,
// until it is dealt with. The clock is pinned so the fixtures land late:
//   a_planned_1  plannedOpen 2026-09-04  -> 82 days overdue on 2026-11-25
//   a_closed_1   reopenAfter 2026-11-01  -> passed, but not a Today item

const NOW = new Date('2026-11-25T17:00:00Z') // midday in New York

function withReminder() {
  const accounts = JSON.parse(fixture('accounts.json'))
  accounts.find((x) => x.id === 'a_open_1').reminders = [{ id: 'r_late', date: '2026-11-20', note: 'Move the DD back', done: false }]
  return { 'bb_local_db/accounts.json': JSON.stringify(accounts) }
}
async function bootLate(page, seed = {}, now = NOW) {
  await page.clock.setFixedTime(now)
  // Record what the app paints on the Home Screen icon.
  await page.addInitScript(() => {
    window.__badge = null
    navigator.setAppBadge = (n) => { window.__badge = n; return Promise.resolve() }
    navigator.clearAppBadge = () => { window.__badge = 0; return Promise.resolve() }
  })
  return bootApp(page, { seed })
}
const badge = (page) => page.evaluate(() => window.__badge)
const todo = (page) => page.locator('#section-today [data-list="todo"]')

test('a planned account past its date stays, marked overdue; a passed reopen date does not show', async ({ page }) => {
  const { errors } = await bootLate(page)
  const item = todo(page).locator('.item', { hasText: 'Planned Provident' })
  await expect(item).toContainText('Open it for $200')
  await expect(item.locator('.late')).toHaveText('82 days overdue')
  await expect(page.locator('#section-today')).not.toContainText('Closed Cooperative')
  await expect.poll(() => badge(page)).toBe(1)
  await expect(page.locator('.nav-btn[data-tab="today"] .badge')).toHaveText('1')
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'today-overdue.png'), fullPage: true, animations: 'disabled' })
  expect(errors).toEqual([])
})

test('a reminder stays until marked done, settles in place, and Undo brings it back', async ({ page }) => {
  const { errors } = await bootLate(page, withReminder())
  const item = todo(page).locator('.item', { hasText: 'Move the DD back' })
  await expect(item.locator('.late')).toHaveText('5 days overdue')
  await expect.poll(() => badge(page)).toBe(2)
  const other = todo(page).locator('.item', { hasText: 'Planned Provident' }), y = (await other.boundingBox()).y
  await item.getByRole('button', { name: 'Done' }).click()
  await expect(item.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect((await other.boundingBox()).y).toBe(y)
  await expect.poll(() => badge(page)).toBe(1)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => badge(page)).toBe(2)
  await item.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(page.locator('#section-today')).not.toContainText('Move the DD back')
  expect(errors).toEqual([])
})

test('Later moves a planned account to the day picked', async ({ page }) => {
  await bootLate(page)
  await todo(page).locator('.item', { hasText: 'Planned Provident' }).getByRole('button', { name: 'Later' }).click()
  await dialog(page).locator('#mv_date').fill('2026-12-01')
  await dialog(page).getByRole('button', { name: 'Move it' }).click()
  await expect.poll(async () => (await saved(page, 'accounts')).find((a) => a.id === 'a_planned_1').dates.plannedOpen).toBe('2026-12-01')
  await expect(page.locator('[data-list="soon"]')).toContainText('Open it December 1')
  await expect(todo(page)).not.toContainText('Planned Provident')
})

// The pay stub at the top: what each account takes from the next paycheck.
test('the next paycheck shows what each account takes and what is left', async ({ page }) => {
  const accounts = JSON.parse(fixture('accounts.json'))
  accounts.find((a) => a.id === 'a_open_1').ddPlan = [{ payrollDate: '2026-12-04', amount: 700 }]
  accounts.find((a) => a.id === 'a_open_2').ddPlan = [{ payrollDate: '2026-12-04', amount: 500 }]
  await bootLate(page, { 'bb_local_db/accounts.json': JSON.stringify(accounts) })
  const stub = page.locator('.stub')
  await expect(stub.locator('.stub-head')).toContainText('$2,000')
  await expect(stub).toContainText('Friday, December 4')
  await expect(stub.locator('.stub-key li')).toHaveText(['Openbank One, Me$700', 'Second Savings, Sam$500', 'The rest, to you$800'])
  // The bar is to scale.
  const w = await stub.locator('.stub-bar > div').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
  expect(Math.abs(w[0] / w[1] - 1.4)).toBeLessThan(0.05)
  await stub.getByRole('button', { name: /Openbank One/ }).click()
  await expect(page.locator('#section-detail h1')).toHaveText('Openbank One')
})

test('Ready to close asks once: Keep settles it, Close closes it', async ({ page }) => {
  await bootLate(page)
  const ready = page.locator('[data-list="ready"] .item')
  await expect(ready).toHaveCount(1)
  await expect(ready).toContainText('Bonus paid Jun 29')
  await ready.getByRole('button', { name: 'Keep' }).click()
  await expect.poll(async () => (await saved(page, 'accounts')).find((a) => a.id === 'a_paid_1').keepOpen).toBe(true)
  await page.reload()
  await page.locator('#section-today h1').waitFor()
  await expect(page.locator('[data-list="ready"]')).toHaveCount(0)
})

test('an account he said he would close is asked about even with no bonus on it', async ({ page }) => {
  const accounts = JSON.parse(fixture('accounts.json'))
  Object.assign(accounts.find((a) => a.id === 'a_open_2'), { closeSoon: true, bonus: 0 })
  await bootLate(page, { 'bb_local_db/accounts.json': JSON.stringify(accounts) })
  const item = page.locator('[data-list="ready"] .item', { hasText: 'Second Savings' })
  await expect(item).toContainText("You're planning to close it")
  await item.locator('.item-end').getByRole('button', { name: 'Close' }).click()
  await expect.poll(async () => (await saved(page, 'accounts')).find((a) => a.id === 'a_open_2').status).toBe('closed')
  expect((await saved(page, 'accounts')).find((a) => a.id === 'a_open_2').dates.closed).toBe('2026-11-25')
})

test("a new account's opening steps are one line, not six", async ({ page }) => {
  const accounts = JSON.parse(fixture('accounts.json'))
  const base = accounts.find((x) => x.id === 'a_open_2')
  accounts.push({ ...base, id: 'a_new', institution: 'Newday Bank', dates: { ...base.dates, plannedOpen: null, opened: '2026-12-08' }, tasks: {}, stepsDone: {} })
  await bootLate(page, { 'bb_local_db/accounts.json': JSON.stringify(accounts) }, new Date('2026-12-12T17:00:00Z'))
  const item = todo(page).locator('.item', { hasText: 'Newday Bank' })
  await expect(item).toHaveCount(1)
  await expect(item).toContainText('6 opening steps left')
  await item.getByRole('button', { name: 'See' }).click()
  await expect(page.locator('#section-detail h1')).toHaveText('Newday Bank')
})
