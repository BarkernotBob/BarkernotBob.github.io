const { test, expect } = require('@playwright/test')
const { bootApp, goTab } = require('./support/boot')

// Step 5 of the build (Isaiah, Dec 4): five tabs plus a gear, a neutral look,
// no emoji, and no "hub" wording.

test('five tabs and a gear: Planned sits under Accounts, Settings is the gear', async ({ page }) => {
  const { errors } = await bootApp(page)
  // The Today tab carries a count badge after its name.
  const names = await page.locator('nav .nav-btn').evaluateAll((bs) => bs.map((b) => b.firstChild.textContent.trim()))
  expect(names).toEqual(['Today', 'Accounts', 'Offers', 'Calendar', 'Reports'])

  await page.click('.nav-btn[data-tab="active"]')
  const chips = page.locator('#section-active .chips').first().locator('.chip')
  await expect(chips).toHaveText(['Planned', 'Open', 'Closed', 'Declined'])

  await page.click('#section-active .chip[data-a1="planned"]')
  await expect(page.locator('#section-planned')).toHaveClass(/active/)
  await expect(page.locator('.nav-btn[data-tab="active"]')).toHaveClass(/active/)
  await expect(page.locator('#section-planned .chip.active').first()).toHaveText('Planned')

  // Back to closed accounts from the Planned list in one tap.
  await page.click('#section-planned .chip[data-a1="closed"]')
  await expect(page.locator('#section-active')).toHaveClass(/active/)
  await expect(page.locator('#section-active .chip.active').first()).toHaveText('Closed')

  await page.click('#settingsBtn')
  await expect(page.locator('#section-settings')).toHaveClass(/active/)
  await expect(page.locator('#settingsBtn')).toHaveClass(/active/)
  await expect(page.locator('.nav-btn.active')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('an empty status list still shows the status chips', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'active')
  await page.click('#section-active .chip[data-a1="declined"]')
  await expect(page.locator('#section-active .chip[data-a1="planned"]')).toBeVisible()
})

test('no emoji and no "hub" anywhere on screen', async ({ page }) => {
  const { errors } = await bootApp(page)
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2B50}\u{23F0}-\u{23FF}\u{FE0F}]/u
  for (const tab of ['today', 'active', 'planned', 'offers', 'calendar', 'reports', 'settings']) {
    await goTab(page, tab)
    const text = await page.locator('body').innerText()
    expect(text.match(EMOJI), `${tab} shows an emoji`).toBeNull()
    expect(/\bhub\b/i.test(text.replace(/github/gi, '')), `${tab} says "hub"`).toBe(false)
  }
  expect(errors).toEqual([])
})
