const fs = require('fs')
const path = require('path')
const { test, expect } = require('@playwright/test')
const { bootApp, bootSynced, fixture, goTab } = require('./support/boot')

// The 7 AM email and phone alert run this app's own code on the home Mac
// (tools/daily_alert.js in the data repo), so what they send and what Today
// shows can't disagree. These hold the two things that depends on: the list
// itself, and that the modules still join into one script.

const APP = path.join(__dirname, '..', '..', 'quartz', 'static', 'bank-bonus')

test('the alert list matches Today, and marks what repeats', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  const accounts = JSON.parse(fixture('accounts.json')), offers = JSON.parse(fixture('offers.json'))
  const planned = accounts.find((a) => a.id === 'a_planned_1')
  // Overdue, and its offer ends in 5 days: every morning until then.
  planned.offerId = 'seed_test_01'
  offers.find((o) => o.id === 'seed_test_01').expires = '2026-12-17'
  // Planned for after its offer ends: said now, not on the day.
  accounts.push({ ...planned, id: 'a_later', institution: 'Later Bank', offerId: 'seed_test_02', dates: { ...planned.dates, plannedOpen: '2026-12-26' },
    ddPlan: [{ payrollDate: '2026-12-12', amount: 500 }] })
  offers.find((o) => o.id === 'seed_test_02').expires = '2026-12-18'
  // The bonus is in: closing it is worth saying once.
  accounts.find((a) => a.id === 'a_paid_1').closeSoon = true
  await bootApp(page, { seed: { 'bb_local_db/accounts.json': JSON.stringify(accounts), 'bb_local_db/offers.json': JSON.stringify(offers) } })
  const items = await page.evaluate(async () => (await import('/static/bank-bonus/today.js')).alertItems())
  const by = Object.fromEntries(items.map((x) => [x.key, x]))
  expect(by['open:a_planned_1']).toMatchObject({ bank: 'Planned Provident', person: 'Me', daily: true })
  expect(by['open:a_planned_1'].text).toBe('Open it for $200. The offer ends December 17')
  expect(by['ends:a_later']).toMatchObject({ daily: true, text: 'The offer ends December 18. You planned to open it December 26' })
  expect(by['ready:a_paid_1']).toMatchObject({ once: true })
  // Nothing about deposits into an account that isn't open yet.
  expect(items.filter((x) => x.account === 'a_later')).toHaveLength(1)
  // Everything on Today's list is in it.
  const keys = await page.locator('[data-list="todo"] .item, [data-list="ready"] .item').evaluateAll((els) => els.map((e) => e.dataset.key))
  expect(keys.length).toBeGreaterThan(1)
  keys.forEach((k) => expect(Object.keys(by), k).toContain(k))
})

test('the modules still join into one script that runs without a page', () => {
  const main = fs.readFileSync(path.join(APP, 'app.js'), 'utf8')
  const names = [...main.matchAll(/^import '\.\/([\w-]+\.js)';$/gm)].map((m) => m[1])
  expect(names.length).toBeGreaterThan(10)
  let src = [...names.map((n) => fs.readFileSync(path.join(APP, n), 'utf8')), main].join('\n')
  src = src.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  expect(src).toMatch(/function todayISO\(\)\{[\s\S]*?\n\}/)
  const started = src.replace(/^\(async \(\)=>\{\n[\s\S]*?^\}\)\(\);$/m, '')
  expect(started, "the start-up block isn't where the tools look for it").not.toBe(src)
  const noop = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : noop), apply: () => noop, construct: () => noop })
  const env = { document: noop, window: noop, navigator: noop, location: noop, localStorage: { getItem: () => null, setItem () {}, removeItem () {} },
    matchMedia: () => ({ matches: false, addEventListener () {} }), setTimeout: () => 0, clearTimeout () {}, esc: String }
  // Two modules using the same name at the top would fail here.
  const out = new Function(...Object.keys(env), started + `
;config = JSON.parse(${JSON.stringify(fixture('config.json'))}); accounts = JSON.parse(${JSON.stringify(fixture('accounts.json'))}); offers = [];
return alertItems();`)(...Object.values(env))
  expect(Array.isArray(out)).toBe(true)
})

test('the bank feed only suggests: Yes records it, No is remembered, and Undo takes it back', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-26T17:00:00Z'))
  const accounts = JSON.parse(fixture('accounts.json')), config = { ...JSON.parse(fixture('config.json')), bankFeed: true }
  const a = accounts.find((x) => x.id === 'a_planned_1')
  accounts.push({ ...a, id: 'a_dd', institution: 'Deposit Bank', offerId: null, status: 'open', bonus: 0, reminders: [], dates: { opened: '2026-11-20' }, ddPlan: [{ payrollDate: '2026-12-11', amount: 1000 }] },
    { ...a, id: 'a_bonus', institution: 'Bonus Bank', offerId: null, status: 'open', bonus: 0, reminders: [], dates: { opened: '2026-09-01' }, ddPlan: [] })
  const before = JSON.stringify(accounts)
  const items = [
    { id: 'deposits:a_dd:2026-12-25', kind: 'deposits', account: 'a_dd', deposits: [{ date: '2026-12-11', amount: 1000 }, { date: '2026-12-25', amount: 1000 }] },
    { id: 'bonus:a_bonus', kind: 'bonus', account: 'a_bonus', date: '2026-12-20', amount: 300 },
    { id: 'unknown:2026-12-25', kind: 'unknown', date: '2026-12-25', amount: 200 },
    { id: 'closed:gone', kind: 'closed', account: 'nope', date: '2026-12-25', amount: 5 }, { id: 'x', kind: '<img src=x>' }, null]
  const { mock, errors } = await bootSynced(page, { prepare: (m) => m.injectRemote({
    'db/accounts.json': before, 'db/config.json': JSON.stringify(config), 'feed/suggestions.json': JSON.stringify({ items }) }) })
  const spots = page.locator('[data-list="spots"] .item')
  await expect(spots).toHaveCount(3)
  await expect(spots.nth(0)).toContainText('Did 2 paychecks since December 11 put $1,000 each in here?')
  // Asked once: the deposit's own "did it land" line waits for the answer.
  await expect(page.locator('[data-list="todo"] .item', { hasText: 'Deposit Bank' }).filter({ hasText: 'deposit landed' })).toHaveCount(0)
  await expect(spots.nth(1)).toContainText('Paid you $300 on December 20. Is that the bonus?')
  await expect(spots.nth(2)).toContainText("$200 on December 25 went to an account that isn't here")
  // A question has to be readable in full, on a phone too.
  expect(await spots.locator('.sub').evaluateAll((els) => els.every((e) => e.scrollHeight <= e.clientHeight + 1))).toBe(true)
  // Nothing is written until he answers.
  expect(mock.readFile('db/accounts.json')).toBe(before)

  const saved = (f) => JSON.parse(mock.readFile(f))
  await spots.nth(0).getByRole('button', { name: 'Yes' }).click()
  await expect.poll(() => saved('db/accounts.json').find((x) => x.id === 'a_dd').ddPlan).toEqual([
    { payrollDate: '2026-12-11', amount: 1000, received: '2026-12-11' }, { payrollDate: '2026-12-25', amount: 1000, received: '2026-12-25' }])
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => saved('db/accounts.json').find((x) => x.id === 'a_dd').ddPlan).toHaveLength(1)
  await expect(spots).toHaveCount(3)

  await spots.nth(1).getByRole('button', { name: 'No' }).click()
  await expect.poll(() => (saved('db/config.json').fed || {})['bonus:a_bonus']).toBe('no')
  expect(saved('db/accounts.json').find((x) => x.id === 'a_bonus').dates.bonusPaidOut).toBeFalsy()
  await page.reload()
  await expect(spots).toHaveCount(2)
  expect(errors).toEqual([])
})

test('coming back the next day shows what the feed saw since', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-26T17:00:00Z'))
  const { mock } = await bootSynced(page, { prepare: (m) => m.injectRemote({
    'db/config.json': JSON.stringify({ ...JSON.parse(fixture('config.json')), bankFeed: true }), 'feed/suggestions.json': '{"items": []}' }) })
  await expect(page.locator('[data-list="spots"]')).toHaveCount(0)
  mock.injectRemote({ 'feed/suggestions.json': JSON.stringify({ items: [{ id: 'u', kind: 'unknown', date: '2026-12-25', amount: 200 }] }) })
  await page.clock.setFixedTime(new Date('2026-12-27T17:00:00Z'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('[data-list="spots"] .item')).toHaveCount(1)
})

test('a token that cannot start the test alert says what to change', async ({ page }) => {
  await bootSynced(page, { prepare: (m) => m.injectRemote({
    'db/config.json': JSON.stringify({ ...JSON.parse(fixture('config.json')), bankFeed: true }), 'feed/suggestions.json': '{"items": []}' }) })
  await page.route(/dispatches$/, (r) => r.fulfill({ status: 403, json: { message: 'Resource not accessible by personal access token' } }))
  await goTab(page, 'settings')
  await page.getByRole('button', { name: 'Send me a test' }).click()
  await expect(page.locator('.toast, #toast').first()).toContainText('Actions: Read and write')
})
