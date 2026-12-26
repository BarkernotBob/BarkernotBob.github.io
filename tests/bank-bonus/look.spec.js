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
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(233, 238, 244)')
  expect(await page.evaluate(async () => { await document.fonts.ready; return ['600 20px Besley', '16px "Instrument Sans"'].map((f) => document.fonts.check(f)) })).toEqual([true, true])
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
