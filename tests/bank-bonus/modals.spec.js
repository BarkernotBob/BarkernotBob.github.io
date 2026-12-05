const { test, expect } = require('@playwright/test')
const { bootApp, goTab } = require('./support/boot')

// Regression cover for the bug this suite found on its first run.
//
// modal() used to remove the overlay from the DOM and only then resolve its
// promise. Every caller that collects input reads its fields on the line after
// `await modal(...)` — so `$('#na_inst').value` was read off null, threw, and
// created nothing. "+ Add Account" and "+ Add Offer", the two ways to enter
// anything by hand, both did nothing at all, silently.
//
// The fix keeps the overlay attached until the caller has resumed. These tests
// pin both halves: the fields must still be readable when the promise settles,
// and the overlay must still be gone afterwards — a modal that lingers would
// swallow every click on the page behind it.

test('a modal that collects input can still be read when it resolves', async ({ page }) => {
  const { errors } = await bootApp(page)
  await goTab(page, 'active')

  await page.getByRole('button', { name: '+ Add Account' }).first().click()
  await page.locator('.modal-ov #na_inst').fill('Readback Bank')
  await page.locator('.modal-ov button[data-mval="save"]').click()

  await expect
    .poll(async () =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem('bb_local_db/accounts.json') || '[]').some(
          (a) => a.institution === 'Readback Bank'
        )
      )
    )
    .toBe(true)
  // The old failure mode was a TypeError on a detached node, so a clean console
  // is part of the assertion, not decoration.
  expect(errors, errors.join('\n')).toEqual([])
})

for (const [how, close] of [
  ['the cancel button', async (page) => page.locator('.modal-ov [data-mcancel]').click()],
  ['the × button', async (page) => page.locator('.modal-ov').getByRole('button', { name: 'Close dialog' }).click()],
  ['a confirming button', async (page) => page.locator('.modal-ov [data-mval]').first().click()],
  ['the Escape key', async (page) => page.keyboard.press('Escape')],
  ['a click outside the card', async (page) => page.mouse.click(5, 5)],
]) {
  test(`closing with ${how} leaves no overlay behind`, async ({ page }) => {
    const { errors } = await bootApp(page)
    await goTab(page, 'offers')

    await page.getByRole('button', { name: '+ Add Offer' }).first().click()
    await expect(page.locator('.modal-ov')).toBeVisible()
    await close(page)

    await expect(page.locator('.modal-ov')).toHaveCount(0)
    // And the page underneath is genuinely usable again — an invisible overlay
    // still catching clicks would pass a "not visible" check and fail this one.
    await goTab(page, 'active')
    await expect(page.locator('#section-active')).toContainText('Openbank One')
    expect(errors, errors.join('\n')).toEqual([])
  })
}

test('two modals in a row: the second opens with its own empty fields', async ({ page }) => {
  const { errors } = await bootApp(page)
  await goTab(page, 'offers')

  await page.getByRole('button', { name: '+ Add Offer' }).first().click()
  await page.locator('.modal-ov #off_inst').fill('First Offer Bank')
  await page.locator('.modal-ov button[data-mval]').first().click()

  await page.getByRole('button', { name: '+ Add Offer' }).first().click()
  await expect(page.locator('.modal-ov')).toHaveCount(1)
  await expect(page.locator('.modal-ov #off_inst')).toHaveValue('')
  expect(errors, errors.join('\n')).toEqual([])
})

// Dec 5, 2026: on a phone the opening plan filled the screen with its only
// Close button at the very bottom and almost no backdrop to tap, so there was
// no way out. Every dialog now has an × that stays in view while it scrolls.
test('a tall dialog on a phone keeps its × in view and it closes the dialog', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 500 })
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page)
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  const card = page.locator('.modal-card')
  await expect(card).toHaveAttribute('role', 'dialog')
  const x = card.getByRole('button', { name: 'Close dialog' })
  await expect(x).toBeInViewport()
  const scrolls = await card.evaluate((el) => el.scrollHeight > el.clientHeight + 100)
  expect(scrolls).toBe(true)
  await card.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await expect(x).toBeInViewport()
  await x.click()
  await expect(page.locator('.modal-ov')).toHaveCount(0)
  expect(errors, errors.join('\n')).toEqual([])
})

// iPhone Home Screen app: the page behind a dialog kept scrolling, and the
// overlay's blur (and the header's) was drawn over the dialog's top, hazing its
// title and ×. The page is now pinned while any dialog is open and put back
// where it was on close, and no blur layer sits behind a dialog.
test('an open dialog pins the page behind it and puts it back on close', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 500 })
  const { errors } = await bootApp(page)
  await goTab(page, 'offers')
  const y0 = await page.evaluate(() => { window.scrollTo(0, 400); return window.scrollY })
  expect(y0).toBeGreaterThan(100)
  await page.evaluate(() => import('/static/bank-bonus/ui.js').then((m) => { window.__p = m.confirmModal('Test?', 'OK') }))
  await expect(page.locator('.modal-card')).toBeVisible()
  const locked = await page.evaluate(() => ({
    pos: getComputedStyle(document.body).position,
    top: document.body.style.top,
    ovBlur: getComputedStyle(document.querySelector('.modal-ov')).backdropFilter,
    barBlur: getComputedStyle(document.querySelector('#appbar')).backdropFilter,
  }))
  expect(locked.pos).toBe('fixed')
  expect(locked.top).toBe(`-${y0}px`)
  expect(locked.ovBlur).toBe('none')
  expect(locked.barBlur).toBe('none')
  // The page under the dialog stays where it was on screen while you scroll.
  const heading = page.locator('#section-offers').first()
  const before = await heading.boundingBox()
  await page.mouse.move(20, 20)
  await page.mouse.wheel(0, 300)
  await page.waitForTimeout(100)
  expect((await heading.boundingBox()).y).toBe(before.y)
  await page.locator('.modal-card button[data-mcancel]').click()
  await expect(page.locator('.modal-ov')).toHaveCount(0)
  const after = await page.evaluate(() => ({ y: window.scrollY, pos: getComputedStyle(document.body).position }))
  expect(after.pos).toBe('static')
  expect(after.y).toBe(y0)
  expect(errors, errors.join('\n')).toEqual([])
})

test('two dialogs in a row leave the page unpinned at its old place', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 500 })
  const { errors } = await bootApp(page)
  await goTab(page, 'offers')
  const y0 = await page.evaluate(() => { window.scrollTo(0, 300); return window.scrollY })
  await page.evaluate(() => import('/static/bank-bonus/ui.js').then(async (m) => {
    const p1 = m.confirmModal('One?', 'OK')
    document.querySelector('.modal-ov [data-mval="yes"]').click()
    await p1
    const p2 = m.confirmModal('Two?', 'OK')
    document.querySelector('.modal-ov:not([data-closing]) [data-mval="yes"]').click()
    await p2
  }))
  await expect(page.locator('.modal-ov')).toHaveCount(0)
  const after = await page.evaluate(() => ({ y: window.scrollY, pos: getComputedStyle(document.body).position }))
  expect(after.pos).toBe('static')
  expect(after.y).toBe(y0)
  expect(errors, errors.join('\n')).toEqual([])
})
