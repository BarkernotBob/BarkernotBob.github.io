const { test, expect } = require('@playwright/test')
const path = require('path')
const { bootApp, bootSynced, goTab, offerCard, openRow, dialog, row, saved, fixture, APP_URL, VIEWPORTS } = require('./support/boot')

// The open deal list (repo bank-bonus-deals): every copy of the app brings its
// offers up to date from it, and what a person did or typed is never changed.
const O = 'db/offers.json', C = 'db/config.json', A = 'db/accounts.json'
const offers = () => JSON.parse(fixture('offers.json'))
const deal = (over) => ({ id: 'doc_new_20261210', institution: 'New Deal Bank', bonus: 350, directDepositTotal: 1000, nbDeposits: 1, daysToCompleteReq: 90,
  fee: { monthly: 0, avoid: [] }, churnable: false, source: { bank: 'https://new.example.com/', read: '2026-12-10' }, notes: 'Open to anyone.', ...over })
const list = (deals, over) => ({ format: 1, updated: '2026-12-10', scope: 'Test deals.', deals, ...over })
// What the page gets for the list; change `.now` to publish another one.
async function serve(page, first) {
  const at = { now: first, calls: 0 }
  await page.clock.setFixedTime(new Date('2026-12-12T17:00:00Z'))
  await page.route('**/bank-bonus-deals/deals.json', (r) => { at.calls++; return at.now ? r.fulfill({ json: at.now }) : r.abort() })
  return at
}
const merge = (page, mine, deals) => page.evaluate(async ([m, d]) => (await import('/static/bank-bonus/deals.js')).mergeDeals(m, d, '2026-12-12'), [mine, deals])
const pull = (page) => page.evaluate(async () => (await import('/static/bank-bonus/deals.js')).pullDeals())
const line = (page) => page.locator('#deal-line')
const rd = (m, p) => JSON.parse(m.readFile(p))

test('someone new gets the current list, and the app waits for it', async ({ page }) => {
  await serve(page, list([deal(), deal({ id: 'doc_biz_1', institution: 'Shop Bank', business: true }), deal({ id: 'doc_gone', institution: 'Gone Bank', ended: true })]))
  await page.setViewportSize(VIEWPORTS.mobile)
  await page.goto(APP_URL)
  await goTab(page, 'offers')
  await expect(line(page)).toHaveText('Indiana and nationwide. Updated December 10')
  await expect(row(page, 'offers', 'New Deal Bank')).toHaveCount(1)
  // With no business set up, those offers are folded away.
  await expect(page.locator('[data-fold="g9"] summary')).toContainText('For a business')
  const mine = await saved(page, 'offers')
  expect(mine.map((o) => [o.id, o.person, o.status])).toEqual([['doc_new_20261210', null, 'backlog'], ['doc_biz_1', 'Business', 'backlog']])
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'deals-new-user.png') })
})

test('with no signal, someone new can try again', async ({ page }) => {
  const at = await serve(page, null)
  await page.setViewportSize(VIEWPORTS.mobile)
  await page.goto(APP_URL)
  await goTab(page, 'offers')
  await expect(line(page)).toContainText("Couldn't get the deal list")
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'deals-no-signal.png') })
  const top = (await line(page).boundingBox()).height
  at.now = list([deal()])
  await line(page).getByRole('button', { name: 'Try again' }).click()
  await expect(row(page, 'offers', 'New Deal Bank')).toHaveCount(1)
  expect((await line(page).boundingBox()).height).toBe(top)
})

test("the list's facts replace what's on file, and a person's own never change", async ({ page }) => {
  await serve(page, null)
  await bootApp(page)
  const o = { id: 'x1', institution: 'Bank X', person: 'Me', status: 'archived', bonus: 100, referralValue: 50, nbDeposits: 3, requiresMultipleDeposits: true, minBalance: 500,
    reopenRule: 'wait', monthsTillReopen: 12, churnable: true, myNotes: 'mine', notes: 'old', noReturn: true, time: { open: 10 }, fee: { monthly: 5, minutes: 9, expectAvoid: false, earlyCloseFee: 25 },
    source: { bank: 'https://mine.example.com/', sheetRows: [3] }, typedFields: ['fee.monthly', 'nbDeposits', 'reopenRule', 'source.bank'] }
  const d = deal({ id: 'x1', institution: 'Bank X', bonus: 300, nbDeposits: 1, directDepositTotal: 800, fee: { monthly: 12, graceMonths: 2 }, reopenRule: 'once', churnable: false, notes: 'new' })
  const [n] = await merge(page, [o], [d])
  // The list's.
  expect(n).toMatchObject({ bonus: 300, directDepositTotal: 800, notes: 'new', fee: { graceMonths: 2 }, source: { read: '2026-12-10' } })
  expect(n.minBalance).toBeUndefined()          // a fact the list leaves out is cleared
  expect(n.monthsTillReopen).toBeUndefined()
  expect(n.fee.earlyCloseFee).toBeUndefined()
  // His: typed terms, with the flag that goes with each, and everything personal.
  expect(n).toMatchObject({ person: 'Me', status: 'archived', referralValue: 50, nbDeposits: 3, requiresMultipleDeposits: true, reopenRule: 'wait', churnable: true, myNotes: 'mine', noReturn: true,
    time: { open: 10 }, fee: { monthly: 5, minutes: 9, expectAvoid: false }, source: { bank: 'https://mine.example.com/', sheetRows: [3] }, typedFields: o.typedFields })
  // Again changes nothing.
  expect(await merge(page, [n], [d])).toBeNull()
})

test('added, ended, deleted and unlisted offers', async ({ page }) => {
  await serve(page, null)
  await bootApp(page)
  const mine = [{ id: 'own', institution: 'Found It Myself', status: 'backlog', bonus: 5 }, { id: 'del', institution: 'Not This', status: 'deleted', deleted: '2026-12-01', bonus: 1 }]
  const out = await merge(page, mine, [deal(), deal({ id: 'over', ended: true }), deal({ id: 'late', expires: '2026-12-11' }), deal({ id: 'del', bonus: 999 }), deal({ id: 'biz', business: true })])
  expect(out.slice(0, 2)).toEqual(mine)
  expect(out.slice(2).map((o) => [o.id, o.person, o.status, o.business])).toEqual([['doc_new_20261210', null, 'backlog', undefined], ['biz', 'Business', 'backlog', undefined]])
  // Ended on the list: marked here. Ended ticked or cleared by hand: kept.
  const on = (over) => [{ ...deal(), status: 'backlog', ...over }]
  expect((await merge(page, on(), [deal({ ended: true })]))[0].ended).toBe(true)
  expect(await merge(page, on({ ended: true, typedFields: ['ended'] }), [deal()])).toBeNull()
  expect((await merge(page, on({ typedFields: ['ended'] }), [deal({ ended: true, bonus: 1 })]))[0].ended).toBeUndefined()
})

test('a check by hand clears the flag until the terms are read again', async ({ page }) => {
  await serve(page, null)
  await bootApp(page)
  const flagged = deal({ needsVerification: true, checked: '2026-12-10' }), o = { ...deal(), status: 'backlog' }
  let [n] = await merge(page, [o], [flagged])
  expect(n).toMatchObject({ needsVerification: true, checked: '2026-12-10' })
  expect(await merge(page, [n], [flagged])).toBeNull()
  const { needsVerification, ...read } = n
  const mine = { ...read, checked: '2026-12-12' }
  expect(await merge(page, [mine], [flagged])).toBeNull()
  ;[n] = await merge(page, [mine], [deal({ needsVerification: true, checked: '2026-12-20' })])
  expect(n).toMatchObject({ needsVerification: true, checked: '2026-12-20' })
  // Settled on the list.
  expect((await merge(page, [n], [deal({ checked: '2026-12-20' })]))[0].needsVerification).toBeUndefined()
})

test('an unsettled deal says so on its page', async ({ page }) => {
  await serve(page, list([deal({ needsVerification: true, notes: 'The end date is unclear.' })]))
  await bootApp(page)
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, 'New Deal Bank', 'Me'))
  await expect(d.locator('.d-note')).toContainText("Part of these terms isn't settled. About this offer, below, says what.")
})

test('a broken, empty, newer or much shorter list is ignored', async ({ page }) => {
  const many = Array.from({ length: 10 }, (_, i) => deal({ id: 'd_' + i, institution: 'Bank ' + i }))
  const at = await serve(page, list(many))
  await bootApp(page)
  await expect.poll(async () => (await saved(page, 'offers')).length).toBe(12)
  const before = await saved(page, 'offers')
  for (const bad of [{}, [], list([]), list(many, { format: 2 }), list(many.slice(0, 6)), list([...many, many[0]]), list([...many, { bonus: 5 }])]) {
    at.now = bad
    expect(await pull(page)).toBe(false)
  }
  expect(await saved(page, 'offers')).toEqual(before)
  await goTab(page, 'offers')
  await expect(line(page)).toContainText('Updated December 10')
})

test('new deals are counted and marked, and an ignored one stays ignored until its terms change', async ({ page }) => {
  const at = await serve(page, list([deal()]))
  await bootApp(page)
  await goTab(page, 'offers')
  await expect(line(page)).toHaveText('Indiana and nationwide. Updated December 10')
  await (await openRow(page, offerCard(page, 'New Deal Bank', 'Me'))).getByRole('button', { name: 'Ignore' }).click()
  at.now = list([deal({ notes: 'Reworded.' }), deal({ id: 'doc_second', institution: 'Second Deal Bank' })], { updated: '2026-12-12' })
  const box = await line(page).boundingBox()
  await pull(page)
  await expect(line(page)).toHaveText('Indiana and nationwide. Updated December 12. 1 new')
  expect(await line(page).boundingBox()).toEqual(box)
  await expect(offerCard(page, 'Second Deal Bank', 'Me')).toContainText('New. $1,000 in direct deposit')
  await expect(page.locator('[data-fold="ignored"] summary')).toContainText('1')
  at.now = list([deal({ bonus: 500 }), deal({ id: 'doc_second', institution: 'Second Deal Bank' })], { updated: '2026-12-12' })
  await pull(page)
  await expect(page.locator('[data-fold="ignored"]')).toHaveCount(0)
  await expect(page.locator('#offer-list')).toContainText("Terms changed since you ignored it")
})

test('ticking Ended by hand sticks through a pull', async ({ page }) => {
  const at = await serve(page, list([deal()]))
  await bootApp(page)
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'New Deal Bank', 'Me'))).getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).locator('#eo_ended').check()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await saved(page, 'offers')).find((o) => o.id === 'doc_new_20261210').typedFields).toEqual(['ended'])
  at.now = list([deal({ bonus: 400 })])
  await pull(page)
  expect((await saved(page, 'offers')).find((o) => o.id === 'doc_new_20261210')).toMatchObject({ ended: true, bonus: 400 })
})

test('old notes become your own notes, and the list has its own', async ({ page }) => {
  const mine = offers(), cfg = JSON.parse(fixture('config.json'))
  Object.assign(mine[0], { notes: 'Call them first', typedFields: ['bonus', 'notes'] })
  await serve(page, list([deal({ id: 'seed_test_01', institution: 'Fixture Federal Credit Union', notes: 'From the list.' })]))
  await bootApp(page, { seed: { 'bb_local_db/offers.json': JSON.stringify(mine), 'bb_local_db/config.json': JSON.stringify({ ...cfg, dataVersion: 3 }) } })
  await expect.poll(async () => (await saved(page, 'offers'))[0].notes).toBe('From the list.')
  expect((await saved(page, 'offers'))[0]).toMatchObject({ myNotes: 'Call them first', typedFields: ['bonus', 'myNotes'], bonus: 300 })
  expect((await saved(page, 'config')).dataVersion).toBe(4)
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, 'Fixture Federal Credit Union', 'Me'))
  await expect(d.locator('[data-fold="research"] summary')).toContainText('About this offer')
  await d.locator('[data-fold="mynotes"] summary').click()
  await expect(d.locator('[data-fold="mynotes"] .prose')).toHaveText('Call them first')
  await page.reload()
  await expect(page.locator('.section.active').first()).toBeVisible()
  await pull(page)
  expect((await saved(page, 'offers'))[0].myNotes).toBe('Call them first')
})

test('synced: a device with an old copy pulls without undoing an edit or a delete made elsewhere', async ({ page }) => {
  const at = await serve(page, null)
  const { mock } = await bootSynced(page, { mock: { strictContentsSha: true }, prepare: (m) => { const c = rd(m, C); c.dataVersion = 4; m.injectRemote({ [C]: JSON.stringify(c, null, 2) }) } })
  await expect.poll(() => page.evaluate(async () => (await import('/static/bank-bonus/deals.js')).dealsFailed)).toBe(true)
  // Another device edits one offer and deletes the other; this one hasn't seen it.
  const now = rd(mock, O)
  Object.assign(now[0], { bonus: 777, typedFields: ['bonus'], myNotes: 'typed on the phone' })
  Object.assign(now[1], { status: 'deleted', deleted: '2026-12-12' })
  mock.injectRemote({ [O]: JSON.stringify(now, null, 2) })
  at.now = list([deal({ id: 'seed_test_01', institution: 'Fixture Federal Credit Union' }), deal({ id: 'seed_test_02', institution: 'Testbank & Trust' }), deal()])
  await pull(page)
  await expect.poll(() => rd(mock, O).length).toBe(3)
  const [x, y, z] = rd(mock, O)
  expect(x).toMatchObject({ bonus: 777, typedFields: ['bonus'], myNotes: 'typed on the phone', directDepositTotal: 1000, notes: 'Open to anyone.' })
  expect(y).toEqual(now[1])
  expect(z.institution).toBe('New Deal Bank')
  // A second pull writes nothing.
  const text = mock.readFile(O)
  await pull(page)
  expect(mock.readFile(O)).toBe(text)
})

test('synced: the first pull saves older data in its new shape, all together', async ({ page }) => {
  await serve(page, list([deal({ id: 'seed_test_01', institution: 'Fixture Federal Credit Union', notes: 'From the list.' })]))
  const { mock, errors } = await bootSynced(page, { mock: { strictContentsSha: true }, prepare: (m) => { const o = rd(m, O); o[0].notes = 'mine'; m.injectRemote({ [O]: JSON.stringify(o, null, 2) }) } })
  const accts = JSON.parse(fixture('accounts.json'))
  await expect.poll(() => rd(mock, O)[0].notes).toBe('From the list.')
  expect(rd(mock, O)[0].myNotes).toBe('mine')
  expect(rd(mock, C).dataVersion).toBe(4)
  expect(rd(mock, A)).toEqual(accts)
  expect(errors).toEqual([])
})

test('terms typed on two devices are both remembered as typed', async ({ page }) => {
  await bootApp(page)
  const v = await page.evaluate(async () => {
    const { mergeThreeWay } = await import('/static/bank-bonus/sync.js')
    const o = (typedFields) => [{ id: 'a', typedFields }]
    return [mergeThreeWay(o(['bonus']), o(['bonus', 'expires']), o(['bonus', 'states'])), mergeThreeWay(o(['bonus', 'expires']), o(['bonus']), o(['bonus', 'expires', 'states']))]
  })
  expect(v.map((m) => m.value[0].typedFields)).toEqual([['bonus', 'expires', 'states'], ['bonus', 'states']])
  expect(v.map((m) => m.clashes)).toEqual([[], []])
})
