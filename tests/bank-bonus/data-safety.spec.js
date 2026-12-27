const { test, expect } = require('@playwright/test')
const { bootSynced, bootApp, goTab, fixture, offerCard, approveOpen, openRow, setSetting } = require('./support/boot')

// Nothing entered may be lost: not by closing the app too soon, having no
// signal, an expired token, a second device, an older copy of the app, or a bad
// backup. Each of these lost or overwrote data before the v1 work (Dec 2026).

const strict = { strictContentsSha: true }
const A = 'db/accounts.json', O = 'db/offers.json', C = 'db/config.json'
const PATHS = [C, A, O]
const rd = (m, p) => JSON.parse(m.readFile(p))
const acct = (m, id) => rd(m, A).find((x) => x.id === id)
const offer = (m, id) => rd(m, O).find((x) => x.id === id)
const mem = (page) => page.evaluate(async () => {
  const s = await import('/static/bank-bonus/store.js')
  return JSON.parse(JSON.stringify({ c: s.config, a: s.accounts, o: s.offers }))
})
const dialog = (page) => page.locator('.modal-ov:not([data-closing])')
const slow = (page, ms, method) => page.route(/api\.github\.com/, async (r, q) => {
  if (!method || q.method() === method) await new Promise((x) => setTimeout(x, ms))
  return r.fallback().catch(() => {})
})
async function openAcct(page, name) {
  await goTab(page, 'active')
  await page.locator('#section-active').getByText(name).first().click()
  await page.locator('#section-detail.active').waitFor()
}
const detailTab = (page, name) => page.locator('#section-detail').getByRole('tab', { name }).click()
const tick = (page, label) => page.getByRole('button', { name: new RegExp('^Done: ' + label) }).click()
const mark = (page) => page.locator('.sync-mark').first()

test('two taps, then the app is closed: both land', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await slow(page, 900, 'PUT')
  await openAcct(page, 'Second Savings')
  await tick(page, 'Turn on e-statements')
  await tick(page, 'Turn on alerts')
  await page.waitForTimeout(200)
  await page.reload()
  await expect.poll(() => Object.keys(acct(mock, 'a_open_2').stepsDone || {}).sort(), { timeout: 8000 }).toEqual(['alerts', 'estatements'])
  await expect(mark(page)).toHaveText('Saved')
})

test('an account opened just before the app is closed lands once', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await slow(page, 200)
  await goTab(page, 'offers')
  await approveOpen(page, offerCard(page, 'Fixture Federal Credit Union', 'Sam'))
  await page.waitForTimeout(300)
  await page.reload()
  const made = () => rd(mock, A).filter((a) => a.offerId === 'seed_test_01').length
  await expect.poll(made, { timeout: 10000 }).toBe(1)
  await expect(mark(page)).toHaveText('Saved')
  expect(made()).toBe(1)
})

test('a note typed with no signal is kept through a reload and lands later', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await openAcct(page, 'Second Savings')
  await detailTab(page, 'Terms')
  let off = true
  await page.route(/api\.github\.com/, (r) => (off ? r.abort() : r.fallback()))
  await page.locator('#d_notes').fill('Confirmation number 12345')
  await page.locator('#d_notes').blur()
  await expect(mark(page)).toHaveText('Waiting to sync')
  await expect(page.locator('#section-detail.active #d_notes')).toHaveValue('Confirmation number 12345')
  await page.reload()
  await expect.poll(async () => (await mem(page)).a.find((x) => x.id === 'a_open_2').notes).toBe('Confirmation number 12345')
  off = false
  await goTab(page, 'active')
  await page.locator('.sync-mark:visible').click()
  await expect.poll(() => acct(mock, 'a_open_2').notes).toBe('Confirmation number 12345')
  await expect(mark(page)).toHaveText('Saved')
})

test('an offer form left open does not put old terms back over newer ones', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  const off = rd(mock, O), x = off.find((o) => o.id === 'seed_test_01')
  x.bonus = 999
  x.additionalRequirements = 'NEW TERM FROM REVIEW'
  mock.injectRemote({ [O]: JSON.stringify(off, null, 2) })
  let release
  const held = new Promise((r) => { release = r })
  await page.route(/\/contents\//, async (r, q) => { if (q.method() === 'GET') await held; return r.fallback() })
  await page.reload()
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'Fixture Federal Credit Union').first())).getByRole('button', { name: 'Edit terms' }).click()
  await page.locator('#eo_notes').fill('just a note')
  release()
  await expect.poll(async () => (await mem(page)).o.find((o) => o.id === 'seed_test_01').bonus).toBe(999)
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => offer(mock, 'seed_test_01').myNotes).toBe('just a note')
  const now = offer(mock, 'seed_test_01')
  expect(now.bonus).toBe(999)
  expect(now.additionalRequirements).toBe('NEW TERM FROM REVIEW')
  expect(now.typedFields).toEqual(['myNotes'])
})

test('going back from an account page does not erase a note from another device', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await openAcct(page, 'Second Savings')
  await detailTab(page, 'Terms')
  await page.locator('#d_notes').focus()
  const list = rd(mock, A)
  list.find((o) => o.id === 'a_open_2').notes = 'NOTE FROM PHONE'
  mock.injectRemote({ [A]: JSON.stringify(list, null, 2) })
  await page.evaluate(async () => (await import('/static/bank-bonus/sync.js')).freshen())
  await page.evaluate(() => document.querySelector('[data-action="backFromDetail"]').click())
  await expect(mark(page)).toHaveText('Saved')
  expect(acct(mock, 'a_open_2').notes).toBe('NOTE FROM PHONE')
})

test('an expired token: says so, keeps the change, and a new token sends it', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  let expired = true
  await page.route(/api\.github\.com/, (r, q) => (expired && !/ghp_fresh/.test(q.headers().authorization || '')
    ? r.fulfill({ status: 401, json: { message: 'Bad credentials' } }) : r.fallback()))
  await page.reload()
  const bar = page.locator('#noticeBar')
  await expect(bar).toContainText('Your GitHub token expired')
  await openAcct(page, 'Second Savings')
  await tick(page, 'Turn on e-statements')
  await expect(mark(page)).toHaveText('Waiting to sync')
  await bar.getByRole('button', { name: 'Replace token' }).click()
  await dialog(page).locator('#tk_new').fill('ghp_fresh_token')
  await dialog(page).getByRole('button', { name: 'Replace', exact: true }).click()
  await expect.poll(() => (acct(mock, 'a_open_2').stepsDone || {}).estatements).toBeTruthy()
  await expect(bar).toBeHidden()
  await expect(mark(page)).toHaveText('Saved')
})

test('opening with an expired token and no kept copy still offers the token box', async ({ page }) => {
  await bootSynced(page, { mock: strict })
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bb_cache_')).forEach((k) => localStorage.removeItem(k)))
  await page.route(/api\.github\.com/, (r, q) => (/ghp_fresh/.test(q.headers().authorization || '') ? r.fallback()
    : r.fulfill({ status: 401, json: { message: 'Bad credentials' } })))
  await page.reload()
  await expect(page.locator('#section-settings')).toContainText('Nothing is lost')
  await page.locator('#noticeBar').getByRole('button', { name: 'Replace token' }).click()
  await dialog(page).locator('#tk_new').fill('ghp_fresh_token')
  await dialog(page).getByRole('button', { name: 'Replace', exact: true }).click()
  await goTab(page, 'active')
  await expect(page.locator('#section-active')).toContainText('Openbank One')
})

test('a token about to run out is mentioned two weeks ahead', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bb_token_ends', new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10)))
  await bootSynced(page)
  await expect(page.locator('#noticeBar')).toContainText('token runs out')
})

test('disconnecting keeps the data here, and reconnecting offers what was added', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await goTab(page, 'settings')
  await page.getByRole('button', { name: 'Disconnect this device' }).click()
  await dialog(page).getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.locator('#toast')).toContainText('keeps its own copy')
  expect((await mem(page)).a.length).toBe(rd(mock, A).length)
  await openAcct(page, 'Second Savings')
  await tick(page, 'Turn on e-statements')
  await goTab(page, 'settings')
  await page.locator('[data-fold="connect"] summary').click()
  await page.locator('#set_repo').fill('testuser/bank-bonus-data')
  await page.locator('#set_token').fill('ghp_test_token')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(dialog(page)).toContainText('1 change your repo doesn')
  await dialog(page).getByRole('button', { name: 'Add' }).click()
  await expect.poll(() => (acct(mock, 'a_open_2').stepsDone || {}).estatements).toBeTruthy()
})

test('data from a newer app is shown but never saved over', async ({ page }) => {
  const { mock } = await bootSynced(page, {
    mock: strict,
    prepare: (m) => { const c = rd(m, C); c.dataVersion = 99; c.newThing = { x: 1 }; m.injectRemote({ [C]: JSON.stringify(c) }) },
  })
  await expect(page.locator('#noticeBar')).toContainText('newer version of the app')
  const head = mock.headSha()
  await openAcct(page, 'Second Savings')
  await tick(page, 'Turn on e-statements')
  await expect(page.locator('#toast')).toContainText('Reload')
  expect(mock.headSha()).toBe(head)
  expect((await mem(page)).a.find((x) => x.id === 'a_open_2').stepsDone).toBeUndefined()
})

test('settings and terms this version does not know are kept', async ({ page }) => {
  const { mock } = await bootSynced(page, {
    mock: strict,
    prepare: (m) => {
      const c = rd(m, C), o = rd(m, O)
      c.ranking = { newKnob: 7, minutes: { open: 30, newMin: 9 } }
      o.find((x) => x.id === 'seed_test_01').fee = { monthly: 10, newFee: 3, avoid: [{ type: 'streak', count: 3 }, { type: 'balance', kind: 'daily', amount: 500, extra: 1 }] }
      m.injectRemote({ [C]: JSON.stringify(c), [O]: JSON.stringify(o) })
    },
  })
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, 'Fixture Federal Credit Union').first())).getByRole('button', { name: 'Edit terms' }).click()
  await page.locator('#eo_notes').fill('n')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => offer(mock, 'seed_test_01').myNotes).toBe('n')
  const f = offer(mock, 'seed_test_01')
  expect(f.fee.avoid).toEqual([{ type: 'streak', count: 3 }, { type: 'balance', kind: 'daily', amount: 500, extra: 1 }])
  expect(f.fee.newFee).toBe(3)
  expect(f.typedFields).toEqual(['myNotes'])
  await goTab(page, 'settings')
  await page.locator('[data-fold="minutes"] summary').click()
  await setSetting(page, 'close', '40')
  await expect.poll(() => rd(mock, C).ranking.minutes.close).toBe(40)
  expect(rd(mock, C).ranking.newKnob).toBe(7)
  expect(rd(mock, C).ranking.minutes.newMin).toBe(9)
})

test('a data upgrade is saved as one commit across all three files', async ({ page }) => {
  const { mock } = await bootSynced(page, {
    mock: strict,
    prepare: (m) => {
      const c = rd(m, C), o = rd(m, O)
      c.dataVersion = 2
      c.plan = { skipped: ['seed_test_01|Me'] }
      o[0].fee = { monthly: 5, avoid: [{ type: 'deposit', amount: 500 }] }
      m.injectRemote({ [C]: JSON.stringify(c), [O]: JSON.stringify(o) })
    },
  })
  await goTab(page, 'settings')
  await page.locator('#set_state').selectOption('IN')
  await expect.poll(() => rd(mock, C).state).toBe('IN')
  expect(rd(mock, C).dataVersion).toBe(4)
  expect(Object.keys(rd(mock, C).ignored)).toEqual(['seed_test_01|Me'])
  expect(rd(mock, O)[0].fee.avoid[0].kind).toBe('total')
  expect(mock.refUpdates).toBe(1)
})

test('offers still in an old shape are upgraded even when the version says they were', async ({ page }) => {
  await bootSynced(page, {
    prepare: (m) => {
      const c = rd(m, C), o = rd(m, O)
      c.dataVersion = 4
      o[0].fee = { monthly: 5, avoid: [{ type: 'deposit', amount: 500 }] }
      m.injectRemote({ [C]: JSON.stringify(c), [O]: JSON.stringify(o) })
    },
  })
  expect((await mem(page)).o[0].fee.avoid[0].kind).toBe('total')
})

test('a bad backup changes nothing; a good one can be undone', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await goTab(page, 'settings')
  const pick = (obj) => page.locator('#importFile').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(obj)) })
  const before = PATHS.map((p) => mock.readFile(p)), one = JSON.parse(fixture('accounts.json')).slice(0, 1)
  const count = (await mem(page)).a.length
  for (const bad of [
    { config: null, accounts: one, offers: [] },
    { config: { people: ['Me'] }, accounts: [{ id: 'x', institution: 'X', status: 'open' }], offers: [] },
    { config: { dataVersion: 99 }, accounts: one, offers: [] },
  ]) {
    await pick(bad)
    await expect(page.locator('#toast')).toContainText("can't be used")
    expect((await mem(page)).a.length).toBe(count)
    expect(PATHS.map((p) => mock.readFile(p))).toEqual(before)
  }
  await pick({ config: { people: ['Me'] }, accounts: one, offers: [] })
  await expect(dialog(page)).toContainText('1 account')
  await dialog(page).getByRole('button', { name: 'Import' }).click()
  await expect.poll(() => rd(mock, A).length).toBe(1)
  await page.locator('#toast .toast-btn').click()
  await expect.poll(() => rd(mock, A).length).toBe(count)
})

test('a bug that would empty the list is refused', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  const count = rd(mock, A).length
  const said = await page.evaluate(async () => {
    const s = await import('/static/bank-bonus/store.js'), l = await import('/static/bank-bonus/load.js')
    s.setAccounts([])
    return l.saveAccounts('x').then(() => '', (e) => e.message)
  })
  expect(said).toContain('would have removed')
  expect((await mem(page)).a.length).toBe(count)
  expect(rd(mock, A).length).toBe(count)
})

test('a closing date before the opening date is refused', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await openAcct(page, 'Second Savings')
  await detailTab(page, 'Money')
  await page.locator('#d_date_closed').fill('2020-01-01')
  await page.locator('#d_date_closed').blur()
  await expect(page.locator('#toast')).toContainText("can't be before")
  await expect(page.locator('#d_date_closed')).toHaveValue('')
  expect(acct(mock, 'a_open_2').dates.closed || null).toBeNull()
})

test('coming back to the app picks up a change made elsewhere', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  await goTab(page, 'active')
  const list = rd(mock, A)
  list[0].institution = 'Changed on phone'
  mock.injectRemote({ [A]: JSON.stringify(list, null, 2) })
  const now = Date.now()
  await page.clock.setFixedTime(new Date(now + 120000))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('#section-active')).toContainText('Changed on phone')
})

test('without sync, two tabs keep both changes', async ({ page, context }) => {
  await bootApp(page)
  const p2 = await context.newPage()
  await bootApp(p2)
  await openAcct(page, 'Openbank One')
  await openAcct(p2, 'Second Savings')
  await page.getByRole('button', { name: /^Done: / }).first().click()
  await tick(p2, 'Turn on e-statements')
  const done = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/accounts.json')).filter((a) => a.stepsDone && Object.keys(a.stepsDone).length).length)
  expect(done).toBe(2)
})

test('restore an earlier version, then undo it', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict })
  const count = rd(mock, A).length
  mock.injectRemote({ [A]: JSON.stringify(rd(mock, A).slice(0, 2), null, 2) })
  await page.reload()
  await expect.poll(async () => (await mem(page)).a.length).toBe(2)
  await goTab(page, 'settings')
  await page.getByRole('button', { name: 'Restore an earlier version' }).click()
  await dialog(page).locator('.version').first().click()
  await expect(dialog(page)).toContainText(`That version has ${count} accounts`)
  await dialog(page).getByRole('button', { name: 'Bring back the accounts' }).click()
  await expect.poll(() => rd(mock, A).length).toBe(count)
  await page.locator('#toast .toast-btn').click()
  await expect.poll(() => rd(mock, A).length).toBe(2)
})
