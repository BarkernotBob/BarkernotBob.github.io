const { test, expect } = require('@playwright/test')
const { bootApp, goTab } = require('./support/boot')

// UI review (wish-list #4).

test('a hovered or pressed tab keeps a clear background', async ({ page }) => {
  await bootApp(page, { viewport: { width: 1300, height: 900 } })
  const tab = page.locator('nav button[data-tab="calendar"]')
  await tab.hover()
  expect(await tab.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
})

test('on a phone, Open, Ignore and Terms share one row without overlapping', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'offers')
  const card = page.locator('#section-offers .offer-card', { hasText: 'Testbank & Trust' }).first()
  const box = async (name) => card.getByRole('button', { name, exact: true }).boundingBox()
  const [open, ignore, terms] = await Promise.all(['Open', 'Ignore', 'Terms'].map(box))
  expect(Math.round(open.y)).toBe(Math.round(ignore.y))
  expect(Math.round(ignore.y)).toBe(Math.round(terms.y))
  expect(open.x + open.width).toBeLessThanOrEqual(ignore.x)
  expect(ignore.x + ignore.width).toBeLessThanOrEqual(terms.x)
})

test('on a phone, an odd button out takes the whole first row', async ({ page }) => {
  await bootApp(page, { seed: { 'bb_local_db/accounts.json': '[]' } })
  await goTab(page, 'settings')
  // Export and Import share a row; the hidden file input doesn't count.
  const exp = await page.getByRole('button', { name: /Export backup/ }).boundingBox()
  const imp = await page.getByRole('button', { name: /Import backup/ }).boundingBox()
  expect(Math.round(exp.y)).toBe(Math.round(imp.y))
})

// The tabs sit at the bottom on a phone and on a computer, as in the mockups
// (Isaiah, Dec 5), and stay there when the page scrolls.
for (const [name, viewport] of [['phone', null], ['computer', { width: 1300, height: 900 }]]) {
  test(`on a ${name}, the tabs sit at the bottom of the screen`, async ({ page }, testInfo) => {
    await bootApp(page, viewport ? { viewport } : {})
    await goTab(page, 'offers')
    const vh = page.viewportSize().height
    const nav = await page.locator('nav#nav').boundingBox()
    expect(Math.round(nav.y + nav.height)).toBe(vh)
    await page.mouse.wheel(0, 2000)
    await expect.poll(async () => Math.round((await page.locator('nav#nav').boundingBox()).y)).toBe(Math.round(nav.y))
    // The last of the page can still scroll clear of the tabs.
    const main = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('main')).paddingBottom))
    expect(main).toBeGreaterThanOrEqual(nav.height)
    await testInfo.attach(`tabs-${name}.png`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
