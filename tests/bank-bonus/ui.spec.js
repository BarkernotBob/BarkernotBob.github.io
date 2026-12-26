const { test, expect } = require('@playwright/test')
const { bootApp, dialog, goTab, offerCard, openRow, row, saved } = require('./support/boot')

// The phone and computer layouts, and clicking that moves nothing.

const box = (l) => l.boundingBox()

test("on a phone, an offer's Open, Ignore and Terms are one row of equal buttons", async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))
  const [open, ignore, terms] = await Promise.all(['Open', 'Ignore', 'Find terms'].map((name) => box(d.locator('.d-btns').getByText(name, { exact: true }))))
  expect(Math.round(open.y)).toBe(Math.round(ignore.y))
  expect(Math.round(ignore.y)).toBe(Math.round(terms.y))
  expect(Math.abs(open.width - ignore.width)).toBeLessThan(2)
  expect(Math.abs(ignore.width - terms.width)).toBeLessThan(2)
  expect(open.height).toBeGreaterThanOrEqual(44)
})

// The tabs sit at the bottom on a phone (Isaiah, Dec 5) and stay there.
test('on a phone, the tabs sit at the bottom and the page clears them', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'offers')
  const vh = page.viewportSize().height, nav = await box(page.locator('#nav'))
  expect(Math.round(nav.y + nav.height)).toBe(vh)
  await page.mouse.wheel(0, 2000)
  await expect.poll(async () => Math.round((await box(page.locator('#nav'))).y)).toBe(Math.round(nav.y))
  const pad = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('main')).paddingBottom))
  expect(pad).toBeGreaterThanOrEqual(nav.height)
})

// The computer layout (Isaiah, Dec 26): menu on the left, list, and the open
// account or offer in a fixed pane beside it.
test('on a computer, the menu is on the left and the picked one opens beside the list', async ({ page }) => {
  const { errors } = await bootApp(page, { viewport: { width: 1440, height: 900 } })
  await goTab(page, 'active')
  const nav = await box(page.locator('#nav')), list = await box(page.locator('#section-active')), pane = await box(page.locator('#pane'))
  expect(nav.x).toBe(0)
  expect(nav.height).toBe(900)
  expect(list.x).toBeGreaterThanOrEqual(nav.width)
  expect(pane.x).toBeGreaterThanOrEqual(list.x + list.width)
  // The first one is open already, and its row is marked.
  await expect(page.locator('#pane h1')).toHaveText('Planned Provident')
  await row(page, 'active', 'Openbank One').locator('.item-main').click()
  await expect(page.locator('#pane h1')).toHaveText('Openbank One')
  await expect(row(page, 'active', 'Openbank One')).toHaveClass(/\bsel\b/)
  await expect(page.locator('#section-active')).toBeVisible()
  // The list hasn't moved.
  expect(await box(page.locator('#section-active'))).toEqual(list)
  // Each list keeps what was open on it.
  await goTab(page, 'offers')
  await goTab(page, 'active')
  await expect(page.locator('#pane h1')).toHaveText('Openbank One')
  expect(errors, errors.join('\n')).toEqual([])
})

test('on a computer, a change in the pane shows in the list right away', async ({ page }) => {
  await bootApp(page, { viewport: { width: 1440, height: 900 } })
  await goTab(page, 'active')
  await row(page, 'active', 'Openbank One').locator('.item-main').click()
  await page.locator('#pane').getByRole('button', { name: 'I closed it' }).click()
  await dialog(page).getByRole('button', { name: 'I closed it' }).click()
  await expect(page.locator('[data-list="open"]')).not.toContainText('Openbank One')
  await expect(page.locator('[data-fold="closed"] .n')).toHaveText('2')
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('[data-list="open"]')).toContainText('Openbank One')
  expect((await saved(page, 'accounts')).find((a) => a.id === 'a_open_1').status).toBe('open')
})

// "Clicking must never reflow the UI."
test('picking a tab, a person or a tick moves nothing around it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await bootApp(page)
  const tabs = page.locator('#nav .nav-btn:visible')
  const at = (l) => l.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10) }))
  const before = await at(tabs)
  for (const t of ['offers', 'calendar', 'active']) { await goTab(page, t); expect(await at(tabs)).toEqual(before) }
  const chips = page.locator('#filter-active .chip'), c0 = await at(chips)
  await chips.nth(1).click()
  expect(await at(chips)).toEqual(c0)
  await chips.nth(0).click()
  const d = await openRow(page, row(page, 'active', 'Openbank One'))
  const seg = d.locator('.seg button'), s0 = await at(seg)
  await seg.nth(1).click()
  expect(await at(d.locator('.seg button'))).toEqual(s0)
  await seg.nth(0).click()
  const checks = d.locator('.todo-list > .step-row'), k0 = await at(checks)
  await checks.nth(0).locator('.step-check').click()
  await expect(checks.nth(0)).toHaveClass(/step-done/)
  expect(await at(checks)).toEqual(k0)
})

test('Undo and the message sit clear of the tabs on a phone', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))
  await d.getByRole('button', { name: 'Ignore' }).click()
  const t = page.locator('.toast.show')
  await expect(t).toContainText('Undo')
  await page.waitForTimeout(300)
  const b = await box(t), nav = await box(page.locator('#nav'))
  expect(b.y + b.height).toBeLessThanOrEqual(nav.y)
})
