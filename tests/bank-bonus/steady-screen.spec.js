const { test, expect } = require('@playwright/test')
const { bootApp, bootSynced, goTab, VIEWPORTS, fixture } = require('./support/boot')

// Isaiah, Dec 6: actions and loading shouldn't move the screen, so changing
// several things in a row is easy. iPhone Safari has no scroll anchoring, so
// Chrome's is turned off here and the app's own is what's tested.
const noAnchoring = (page) => page.addStyleTag({ content: '* { overflow-anchor: none !important; }' })
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))

function manyOffers() {
  const base = JSON.parse(fixture('offers.json'))
  const out = []
  for (let i = 0; i < 24; i++) {
    const o = JSON.parse(JSON.stringify(base[i % base.length]))
    Object.assign(o, { id: 'steady_' + i, institution: 'Steady Bank ' + i, person: 'Me', bonus: 300 + i * 25 })
    out.push(o)
  }
  return JSON.stringify(out, null, 2)
}

const bankOf = (item) => item.locator('.item-main b').innerText()

test('on a phone, back from an ignored offer the list is where it was', async ({ page }) => {
  const { errors } = await bootApp(page, { seed: { 'bb_local_db/offers.json': manyOffers() } })
  await noAnchoring(page)
  await goTab(page, 'offers')
  const lines = page.locator('[data-list="rank"] .item')
  await expect(lines).toHaveCount(24)
  await lines.nth(4).evaluate((c) => window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 300))
  await frame(page)
  for (let n = 0; n < 3; n++) {
    const target = lines.nth(4), name = await bankOf(target)
    const top = await target.evaluate((c) => c.getBoundingClientRect().top)
    await target.locator('.item-main').evaluate((b) => b.click())
    await page.locator('#section-detail').getByRole('button', { name: 'Ignore' }).click()
    await expect(page.locator('#section-offers')).toBeVisible()
    await expect(page.locator('[data-fold="ignored"]', { hasText: name })).toHaveCount(1)
    await frame(page)
    // The next one has taken its place.
    const now = await lines.nth(4).evaluate((c) => c.getBoundingClientRect().top)
    expect(Math.abs(now - top), `after ignoring ${name}`).toBeLessThan(2)
  }
  expect(errors, errors.join('\n')).toEqual([])
})

test('on a computer, opening and ignoring offers never moves the list', async ({ page }) => {
  const { errors } = await bootApp(page, { viewport: VIEWPORTS.desktop, seed: { 'bb_local_db/offers.json': manyOffers() } })
  await noAnchoring(page)
  await goTab(page, 'offers')
  const lines = page.locator('[data-list="rank"] .item')
  const tops = () => lines.evaluateAll((els) => els.slice(0, 6).map((e) => Math.round(e.getBoundingClientRect().top)))
  const before = await tops()
  for (let n = 0; n < 3; n++) {
    await lines.nth(3).locator('.item-main').click()
    await expect(page.locator('#section-detail')).toBeVisible()
    expect(await tops()).toEqual(before)
    await page.locator('#section-detail').getByRole('button', { name: 'Ignore' }).click()
    await frame(page)
    expect(await tops()).toEqual(before)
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
  // Another device changes the top line, so a line above gets taller.
  const lines = page.locator('[data-list="rank"] .item')
  const first = await bankOf(lines.first())
  const changed = JSON.parse(offersText)
  changed.find((o) => o.institution === first).institution = first + ' with a much longer name that needs a second and a third line'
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
  await lines.nth(5).evaluate((c) => window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 200))
  await frame(page)
  const name = await bankOf(lines.nth(5))
  const line = page.locator('[data-list="rank"] .item', { hasText: name })
  const top = await line.evaluate((c) => c.getBoundingClientRect().top)
  release()
  await expect(lines.first()).toContainText('much longer name')
  await frame(page)
  const now = await line.evaluate((c) => c.getBoundingClientRect().top)
  expect(Math.abs(now - top)).toBeLessThan(2)
})
