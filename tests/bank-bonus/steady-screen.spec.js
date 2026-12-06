const { test, expect } = require('@playwright/test')
const { bootApp, bootSynced, goTab, fixture } = require('./support/boot')

// Isaiah, Dec 6: actions and loading shouldn't move the screen, so changing
// several things in a row is easy. iPhone Safari has no scroll anchoring, so
// Chrome's is turned off here and the app's own is what's tested.
const noAnchoring = (page) => page.addStyleTag({ content: '* { overflow-anchor: none !important; }' })
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))

function manyOffers() {
  const base = JSON.parse(fixture('offers.json'))
  const out = []
  for (let i = 0; i < 10; i++) {
    const o = JSON.parse(JSON.stringify(base[i % base.length]))
    Object.assign(o, { id: 'steady_' + i, institution: 'Steady Bank ' + i, person: 'Me', bonus: 300 + i * 25 })
    out.push(o)
  }
  return JSON.stringify(out, null, 2)
}

test('ignoring offers one after another keeps the next one in the same place', async ({ page }) => {
  const { errors } = await bootApp(page, { seed: { 'bb_local_db/offers.json': manyOffers() } })
  await noAnchoring(page)
  await goTab(page, 'offers')
  const cards = page.locator('#section-offers .offer-card')
  await expect(cards).toHaveCount(10)
  await cards.nth(3).evaluate((c) => window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 300))
  await frame(page)
  for (let n = 0; n < 3; n++) {
    const target = cards.nth(3)
    const name = (await target.locator('.card-title').innerText()).split('\n')[0].trim()
    const top = await target.evaluate((c) => c.getBoundingClientRect().top)
    // A plain click from the page: Playwright's own click may scroll first to
    // clear the tab bar, which would move the card before it's measured.
    await target.getByRole('button', { name: 'Ignore', exact: true }).evaluate((b) => b.click())
    await expect(page.locator('#section-offers .offer-ignored', { hasText: name })).toHaveCount(1)
    await frame(page)
    const now = await cards.nth(3).evaluate((c) => c.getBoundingClientRect().top)
    expect(Math.abs(now - top), `after ignoring ${name}`).toBeLessThan(2)
  }
  expect(errors, errors.join('\n')).toEqual([])
})

// Layout shifts while the app opens, with what moved, for each tab.
async function shiftsOnLoad(page) {
  await frame(page)
  await page.waitForTimeout(800)
  return page.evaluate(() => new Promise((resolve) => {
    const out = []
    new PerformanceObserver((list) => {
      list.getEntries().forEach((e) => {
        if (e.hadRecentInput) return
        out.push({ value: e.value, sources: (e.sources || []).map((s) => s.node ? (s.node.id || s.node.className || s.node.nodeName) : '?') })
      })
    }).observe({ type: 'layout-shift', buffered: true })
    setTimeout(() => resolve(out), 100)
  }))
}

for (const tab of ['today', 'active', 'offers', 'calendar']) {
  test(`opening the app on ${tab} doesn't move anything once it's drawn`, async ({ page }) => {
    await page.addInitScript((t) => { if (!localStorage.getItem('bb_tab')) localStorage.setItem('bb_tab', t) }, tab)
    await bootApp(page)
    const shifts = await shiftsOnLoad(page)
    const total = shifts.reduce((s, e) => s + e.value, 0)
    expect(total, JSON.stringify(shifts)).toBeLessThan(0.01)
  })
}

test('a synced device that opens from its kept copy keeps your place when a newer copy arrives', async ({ page }) => {
  const offersText = manyOffers()
  const { mock } = await bootSynced(page, { prepare: (m) => m.injectRemote({ 'db/offers.json': offersText }) })
  await goTab(page, 'offers')
  // Another device adds a long note to the top card, so a card above gets taller.
  const first = (await page.locator('#section-offers .offer-card').first().locator('.card-title').innerText()).split('\n')[0].trim()
  const changed = JSON.parse(offersText)
  changed.find((o) => o.institution === first).notes = 'A long note. '.repeat(40)
  mock.injectRemote({ 'db/offers.json': JSON.stringify(changed, null, 2) })
  let release
  const held = new Promise((r) => { release = r })
  await page.route('**://api.github.com/repos/*/*/contents/**', async (route, req) => {
    if (req.method() === 'GET') await held
    return route.fallback()
  })
  await page.reload()
  await page.locator('#section-offers.active').waitFor()
  await noAnchoring(page)
  const cards = page.locator('#section-offers .offer-card')
  await cards.nth(5).evaluate((c) => window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 200))
  await frame(page)
  const name = (await cards.nth(5).locator('.card-title').innerText()).split('\n')[0].trim()
  const card = page.locator('#section-offers .offer-card', { hasText: name })
  const top = await card.evaluate((c) => c.getBoundingClientRect().top)
  release()
  await expect(page.locator('#section-offers .offer-notes').first()).toContainText('A long note')
  await frame(page)
  const now = await card.evaluate((c) => c.getBoundingClientRect().top)
  expect(Math.abs(now - top)).toBeLessThan(2)
})
