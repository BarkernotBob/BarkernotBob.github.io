const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp } = require('./support/boot')

// Issue #12: anything whose date has passed stays on Today, marked overdue,
// until it is dealt with. The clock is pinned so the fixtures land late:
//   a_planned_1  plannedOpen 2026-09-04  -> 82 days overdue on 2026-11-25
//   a_closed_1   reopenAfter 2026-11-01  -> passed, but not a Today item (it shows in Offers)

const NOW = new Date('2026-11-25T17:00:00Z') // midday in New York
const FIXTURE = path.join(__dirname, 'fixtures', 'db', 'accounts.json')

const accountsInStore = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/accounts.json') || '[]'))

function accountsWithReminder() {
  const accounts = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  const a = accounts.find((x) => x.id === 'a_open_1')
  a.reminders = [{ id: 'r_late', date: '2026-11-20', note: 'Move the DD back', done: false }]
  return JSON.stringify(accounts)
}

async function bootLate(page, seed) {
  await page.clock.setFixedTime(NOW)
  // Record what the app paints on the Home Screen icon.
  await page.addInitScript(() => {
    window.__badge = null
    navigator.setAppBadge = (n) => { window.__badge = n; return Promise.resolve() }
    navigator.clearAppBadge = () => { window.__badge = 0; return Promise.resolve() }
  })
  return bootApp(page, seed ? { seed } : {})
}

test('Today: a planned account past its open date stays, marked overdue', async ({ page }) => {
  const { errors } = await bootLate(page)
  const today = page.locator('#section-today')
  await expect(today).not.toContainText('Nothing due today')
  const toOpen = today.locator('.card', { hasText: 'Accounts to open' })
  await expect(toOpen).toContainText('Planned Provident')
  await expect(toOpen.locator('.late')).toHaveText('82 days overdue')
  expect(errors).toEqual([])
})

test('Today: a passed reopen date is not a Today item or counted in the badge', async ({ page }) => {
  const { errors } = await bootLate(page)
  const today = page.locator('#section-today')
  await expect(today).toContainText('Planned Provident')
  await expect(today).not.toContainText('Eligible to reopen')
  await expect(today).not.toContainText('Closed Cooperative')
  // Only the overdue planned open counts.
  await expect.poll(() => page.evaluate(() => window.__badge)).toBe(1)
  await expect(page.locator('.nav-btn[data-tab="today"] .badge')).toHaveText('1')
  const shot = path.join(__dirname, 'screenshots', 'today-overdue.png')
  await page.screenshot({ path: shot, fullPage: true, animations: 'disabled' })
  expect(errors).toEqual([])
})

test('Today: a reminder dated before today stays until marked done', async ({ page }) => {
  const { errors } = await bootLate(page, { 'bb_local_db/accounts.json': accountsWithReminder() })
  const today = page.locator('#section-today')
  const reminders = today.locator('.card', { hasText: 'Reminders' })
  await expect(reminders).toContainText('Move the DD back')
  await expect(reminders.locator('.late')).toHaveText('5 days overdue')
  // Overdue open + reminder.
  await expect.poll(() => page.evaluate(() => window.__badge)).toBe(2)

  await reminders.getByRole('button', { name: 'Done' }).click()
  await expect(reminders.getByRole('button', { name: 'Done ✓' })).toBeDisabled()
  await expect.poll(() => page.evaluate(() => window.__badge)).toBe(1)
  await page.reload()
  await expect(page.locator('#section-today')).not.toContainText('Move the DD back')
  expect(errors).toEqual([])
})
