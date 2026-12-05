const { test, expect } = require('@playwright/test')
const path = require('path')
const { bootApp, goTab } = require('./support/boot')

// Calendar shows the plan (Isaiah, Dec 5: "the calendar doesn't show the planned
// accounts"). Worked out for the fixtures on Nov 26, 2026 (the plan spec has the
// same openings): Testbank & Trust for Me and Fixture FCU for Me and Sam open
// Nov 26 and fill the Dec 18 payday ($1,250 + $500 + $250 of $2,000). Testbank
// for Sam waits for that paycheck to post and opens Dec 19 (Dec 5 rule).
// Testbank for Me is due 60 days in (Jan 25), its bonus posts 30 days later and
// it can close the same day (Feb 24), when Fixture FCU's 90 days are due.
// The Planned Provident account (planned for Sep 4) shows its own dates too.

async function boot(page) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, {})
}
const day = (page, iso) => page.locator(`[data-action="calDay"][data-a1="${iso}"]`)

test('the calendar shows the plan: openings, deposits and each dated step', async ({ page }, testInfo) => {
  const { errors } = await boot(page)
  await goTab(page, 'calendar')
  const cal = page.locator('#section-calendar')
  await expect(cal.locator('.cal-month-sub')).toHaveText('3 to open')
  await expect(day(page, '2026-11-26').locator('.cal-ev-open')).toHaveText('Open 3')

  await day(page, '2026-11-26').click()
  const dlg = page.locator('.modal-ov:not([data-closing])')
  const rows = dlg.locator('.cal-day-evs .reminder-item')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Open')
  await expect(rows.nth(0)).toContainText('Testbank & Trust')
  await expect(rows.nth(0)).toContainText('suggested')
  // A suggested account opens the plan, where it can be accepted.
  await rows.nth(0).click()
  await expect(page.locator('.modal-ov:not([data-closing]) .plan-item')).toHaveCount(4)
  await page.locator('.modal-ov:not([data-closing])').getByRole('button', { name: 'Close', exact: true }).click()

  await page.getByRole('button', { name: 'Next month' }).click()
  await expect(cal.locator('.cal-month-sub')).toHaveText('$2,000.00 planned · 1 to open')
  await expect(day(page, '2026-12-18')).toHaveClass(/cal-full/)
  await day(page, '2026-12-18').click()
  await expect(dlg).toContainText('Testbank & Trust')
  await expect(dlg).toContainText('$1,250.00')
  await expect(dlg).toContainText('$500.00')
  await expect(dlg).toContainText('$250.00')
  await expect(dlg).toContainText('$2,000.00 of $2,000.00')
  await dlg.getByRole('button', { name: 'Close', exact: true }).click()
  // The Planned account's requirements fall due Dec 3.
  await expect(day(page, '2026-12-03').locator('.cal-ev-req')).toHaveText('Due')
  await page.locator('#section-calendar .card').screenshot({ path: path.join(__dirname, 'screenshots', 'calendar-plan.png') })
  await testInfo.attach('calendar-plan', { path: path.join(__dirname, 'screenshots', 'calendar-plan.png'), contentType: 'image/png' })

  await page.getByRole('button', { name: 'Next month' }).click()
  await expect(day(page, '2027-01-25').locator('.cal-ev-req')).toHaveText('Due')
  await page.getByRole('button', { name: 'Next month' }).click()
  const feb24 = day(page, '2027-02-24')
  await expect(feb24.locator('.cal-ev-bonus')).toHaveText('Bonus')
  await expect(feb24.locator('.cal-ev-close')).toHaveText('Close')
  await expect(feb24.locator('.cal-ev-req')).toHaveText('Due 2')
  await feb24.click()
  await expect(dlg.locator('.cal-day-evs .reminder-item')).toHaveCount(4)
  await expect(dlg).toContainText('Bonus should post')
  await expect(dlg).toContainText('Can close')
  expect(errors).toEqual([])
})
