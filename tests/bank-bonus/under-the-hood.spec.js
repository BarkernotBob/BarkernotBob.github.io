const { test, expect } = require('@playwright/test')
const { bootApp, goTab } = require('./support/boot')

// Ranking window (Isaiah, Dec 5): "lay out for me the best case scenario 2027
// year... let me take a look under the hood." Each offer shows every way it can
// be done with the picked way marked, then a best-case 2027 from the plan. Worked
// out for the fixtures: 4 accounts, $1,600 in bonuses, 5 hours best case;
// Testbank for Sam splits paychecks, so it takes 1 hr 45 min now.

const live = (page) => page.locator('.modal-ov:not([data-closing])')

async function boot(page) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, {})
}

test('Under the hood shows each offer worked out and a best-case 2027', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await page.locator('#section-offers .rank-summary').getByRole('button', { name: 'Under the hood' }).click()
  const dlg = live(page)
  await expect(dlg.locator('.oc-title')).toHaveText('Under the hood')
  await expect(dlg).toContainText('Each offer, worked out')

  const offers = dlg.locator('details.hood-offer')
  await expect(offers).toHaveCount(2)
  await expect(offers.nth(0).locator('summary')).toContainText('#1 Testbank & Trust')
  await expect(offers.nth(0).locator('summary')).toContainText('$267/hr')
  await offers.nth(0).locator('summary').click()
  // Two ways: leave the deposits in, or sweep them out. Leaving them pays more.
  await expect(offers.nth(0).locator('tbody tr')).toHaveCount(2)
  await expect(offers.nth(0).locator('tr.hood-pick')).toHaveCount(1)
  await expect(offers.nth(0).locator('tr.hood-pick')).toContainText('picked')

  const best = dlg.locator('.hood-best')
  await expect(best).toContainText('Best-case 2027')
  await expect(best).toContainText('$1,600')
  await expect(best).toContainText('5 hr')
  await expect(best).toContainText('every application is approved')
  const rows = best.locator('table.hood-year tbody tr')
  await expect(rows).toHaveCount(4)
  for (const t of await rows.locator('td:first-child').allTextContents()) expect(t).toMatch(/\/27$/)
  await expect(rows.filter({ hasText: 'Testbank & Trust (Sam)' })).toContainText('now 1 hr 45 min')

  await dlg.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(live(page)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('each plan item shows its time, best case', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  const items = live(page).locator('.plan-item')
  await expect(items).toHaveCount(4)
  await expect(items.nth(0)).toContainText('Time: 1 hr 30 min best case')
  for (let i = 0; i < 4; i++) await expect(items.nth(i)).toContainText(/Time: .+ best case/)
  expect(errors).toEqual([])
})
