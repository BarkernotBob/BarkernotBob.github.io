const { test, expect } = require('@playwright/test')
const { bootApp, goTab } = require('./support/boot')

// Isaiah, Dec 4 and 26: five tabs plus a gear, no emoji, no "hub" wording,
// light only.

test('five tabs and a gear on a phone, Settings in the menu on a computer', async ({ page }) => {
  const { errors } = await bootApp(page)
  const names = () => page.locator('#nav .nav-btn:visible .t').allTextContents()
  expect(await names()).toEqual(['Today', 'Accounts', 'Offers', 'Calendar', 'Reports'])
  await page.click('#settingsBtn')
  await expect(page.locator('#section-settings')).toHaveClass(/active/)
  await page.setViewportSize({ width: 1440, height: 900 })
  expect(await names()).toEqual(['Today', 'Accounts', 'Offers', 'Calendar', 'Reports', 'Settings'])
  expect(errors).toEqual([])
})

test('no emoji and no "hub" anywhere on screen', async ({ page }) => {
  const { errors } = await bootApp(page)
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2B50}\u{23F0}-\u{23FF}\u{FE0F}]/u
  for (const tab of ['today', 'active', 'offers', 'calendar', 'reports', 'settings']) {
    await goTab(page, tab)
    const text = await page.locator('body').innerText()
    expect(text.match(EMOJI), `${tab} shows an emoji`).toBeNull()
    expect(/\bhub\b/i.test(text.replace(/github/gi, '')), `${tab} says "hub"`).toBe(false)
    expect(text.includes('—'), `${tab} has an em dash`).toBe(false)
  }
  expect(errors).toEqual([])
})

test('it stays light when the device is dark, with its own typefaces', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await bootApp(page)
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(255, 255, 255)')
  expect(await page.evaluate(async () => { await document.fonts.ready; return ['300 20px "Bricolage Grotesque"', '16px "Bricolage Grotesque"'].map((f) => document.fonts.check(f)) })).toEqual([true, true])
})

// iPhone zooms the page when a field under 16px is tapped, and a double tap
// zooms anywhere that allows it.
test('no field is small enough to make a phone zoom in, and numbers get the number pad', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'settings')
  const f = await page.locator('#section-settings').evaluate((s) => [...s.querySelectorAll('input:not([type=checkbox]):not([type=file]), select, textarea')]
    .map((e) => ({ id: e.id, size: parseFloat(getComputedStyle(e).fontSize), type: e.type, mode: e.inputMode })))
  expect(f.filter((x) => x.size < 16)).toEqual([])
  expect(f.filter((x) => x.type === 'number' && !x.mode)).toEqual([])
  expect(await page.evaluate(() => getComputedStyle(document.body).touchAction)).toBe('manipulation')
})

// Isaiah, Dec 26: on the Home Screen, iOS blurred the top 30px of the page
// (over "Saved" and the title) and left a gap under the tabs. The blur stops
// when something solid with a real height is fixed at the very top.
test('nothing sits under the top edge of the phone, and the tabs reach past the bottom', async ({ page }) => {
  await bootApp(page)
  const strip = await page.locator('#edge').evaluate((e) => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return { pos: c.position, bg: c.backgroundColor, top: r.top, width: r.width, height: r.height } })
  expect(strip).toEqual({ pos: 'fixed', bg: await page.evaluate(() => getComputedStyle(document.body).backgroundColor), top: 0, width: await page.evaluate(() => window.innerWidth), height: 12 })
  const top = (sel) => page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().top)
  for (const tab of ['today', 'active', 'offers', 'calendar', 'reports', 'settings']) {
    await goTab(page, tab)
    expect(await top(`#section-${tab} h1`), tab).toBeGreaterThanOrEqual(30)
  }
  expect(await top('#corner')).toBeGreaterThanOrEqual(12)
  await goTab(page, 'active')
  await page.locator('#section-active .item-main').first().click()
  expect(await top('#section-detail .back')).toBeGreaterThanOrEqual(12)
  const under = await page.locator('#nav').evaluate((e) => { const c = getComputedStyle(e, '::after'); return { bg: c.backgroundColor === getComputedStyle(e).backgroundColor, height: parseFloat(c.height) } })
  expect(under).toEqual({ bg: true, height: 80 })
})

test('the tabs step aside while typing on a phone', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 402, height: 812 }, hasTouch: true, isMobile: true })).newPage()
  await bootApp(page)
  await goTab(page, 'settings')
  await page.locator('#section-settings input:not([type=checkbox]):not([type=date]):not([type=file])').first().focus()
  await expect(page.locator('#nav')).toHaveCSS('visibility', 'hidden')
  await page.evaluate(() => document.activeElement.blur())
  await expect(page.locator('#nav')).toHaveCSS('visibility', 'visible')
})
