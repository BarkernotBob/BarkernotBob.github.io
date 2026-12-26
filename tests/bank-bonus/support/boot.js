// Test bootstrap for the Bank Bonus Tracker (GAP-W2).
//
// bank-bonus is local-first: unless a GitHub token is connected it reads and
// writes localStorage, and never touches the network. So most tests seed the
// browser store directly from the fixtures and run with GitHub blocked outright
// — faster, and it exercises the path the app actually defaults to.
//
// bootSynced() is the other half: it flips the app into 'github' mode and
// installs the shared mock, for the sync flow specifically.
const fs = require('fs')
const path = require('path')
const { installGitHubMock } = require('../../shared/mock-github')

const APP_URL = '/static/bank-bonus/index.html'
const FIXTURES = path.join(__dirname, '..', 'fixtures', 'db')

// The three widths CLAUDE.md calls out: phone, tablet, desktop.
const VIEWPORTS = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 900, height: 1000 },
  desktop: { width: 1300, height: 900 },
}

function fixture(name) {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8')
}

// Everything the app reads out of localStorage on a local-mode boot.
function localSeed(overrides = {}) {
  return {
    bb_store_mode: 'local',
    bb_seeded: '1', // skip the starter-catalog seeding, so tests see only fixtures
    bb_me: 'Me',
    'bb_local_db/config.json': fixture('config.json'),
    'bb_local_db/accounts.json': fixture('accounts.json'),
    'bb_local_db/offers.json': fixture('offers.json'),
    ...overrides,
  }
}

// Collect console errors and uncaught page errors so any test can assert the
// console stayed clean.
function watchConsole(page) {
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(String(err)))
  return errors
}

async function ready(page) {
  // #main is populated by init(); the nav only appears once a section rendered.
  await page.locator('.nav-btn[data-tab="today"]').waitFor({ state: 'visible' })
  await page.locator('.section.active').first().waitFor({ state: 'visible' })
}

// Boot in local mode with the fixtures seeded. Any api.github.com request is a
// failure of the local-first promise, so they are recorded and aborted.
async function bootApp(page, { viewport = VIEWPORTS.mobile, seed = {} } = {}) {
  const errors = watchConsole(page)
  const githubCalls = []
  await page.setViewportSize(viewport)
  // addInitScript runs on EVERY navigation, a reload included. Seed only what
  // is missing, or a test that reloads to prove something persisted would have
  // its own saved value overwritten by the fixture on the way back in.
  await page.addInitScript((store) => {
    for (const [k, v] of Object.entries(store)) {
      if (localStorage.getItem(k) === null) localStorage.setItem(k, v)
    }
  }, localSeed(seed))
  await page.route('**://api.github.com/**', (route, req) => {
    githubCalls.push(req.url())
    return route.abort()
  })
  await page.goto(APP_URL)
  await ready(page)
  return { errors, githubCalls, VIEWPORTS }
}

// Boot with GitHub sync on, backed by the shared mock.
async function bootSynced(page, { viewport = VIEWPORTS.mobile, mock: mockOpts = {}, prepare } = {}) {
  const errors = watchConsole(page)
  await page.setViewportSize(viewport)
  await page.addInitScript(() => {
    // Same "only if missing" rule as bootApp — see the note there.
    const seed = {
      bb_store_mode: 'github',
      bb_repo: 'testuser/bank-bonus-data',
      bb_token: 'ghp_test_token',
      bb_login: 'testuser',
      bb_me: 'Me',
      bb_method: 'token',
      bb_seeded: '1',
    }
    for (const [k, v] of Object.entries(seed)) {
      if (localStorage.getItem(k) === null) localStorage.setItem(k, v)
    }
  })
  const mock = await installGitHubMock(page, { fixturesDir: FIXTURES, ...mockOpts })
  // Lets a test shape the repo (mock.injectRemote) before the app first loads it.
  if (prepare) await prepare(mock)
  await page.goto(APP_URL)
  await ready(page)
  return { errors, mock, VIEWPORTS }
}

// Switch tabs and wait for that section to be the active one. Settings is the
// gear on a phone and in the side menu on a computer.
async function goTab(page, tab) {
  const nav = page.locator(`.nav-btn[data-tab="${tab}"]`)
  if (tab === 'settings' && !(await nav.isVisible())) {
    // An open account or offer takes the whole phone; the gear is on the lists.
    if (!(await page.locator('#settingsBtn').isVisible())) await page.click('.nav-btn[data-tab="today"]')
    await page.click('#settingsBtn')
  }
  else await nav.click()
  await page.locator(`#section-${tab}.active`).waitFor({ state: 'visible' })
}

// The open dialog, if there is one.
const dialog = (page) => page.locator('.modal-ov:not([data-closing])')

// One line of a list, by bank and (when a bank shows once for each person) whose.
function row(page, section, bank, person) {
  const r = page.locator(`#section-${section} .item`, { has: page.locator('b', { hasText: new RegExp(`^${bank}$`) }) })
  return person ? r.filter({ has: page.locator('.who', { hasText: person }) }) : r
}
const offerCard = (page, bank, person) => row(page, 'offers', bank, person)

// Open the page of an offer or an account from its line in a list.
async function openRow(page, r) {
  const fold = r.locator('xpath=ancestor::details[not(@open)]')
  if (await fold.count()) await fold.locator('summary').click()
  await r.locator('.item-main').click()
  await page.locator('#section-detail.active').waitFor({ state: 'visible' })
  return page.locator('#section-detail')
}
const accountPage = (page, bank, person) => goTab(page, 'active').then(() => openRow(page, row(page, 'active', bank, person)))

// Open on an offer's page, then Approved on the Opening Checklist (Isaiah, Dec
// 5). With close, the approved account's checklist is closed without saving.
async function approveOpen(page, r, { close = true } = {}) {
  await (await openRow(page, r)).getByRole('button', { name: 'Open', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Approved', exact: true }).click()
  if (close) {
    await dialog(page).locator('#oc_opened').waitFor()
    await dialog(page).locator('.modal-x').click()
  }
}

// The saved data, as the app wrote it (local mode).
const saved = (page, name) => page.evaluate((n) => JSON.parse(localStorage.getItem(`bb_local_db/${n}.json`)), name)

// Your plan, from the line at the top of Offers, once it's worked out.
async function openPlan(page) {
  await goTab(page, 'offers')
  await page.locator('.plan-strip').click()
  const d = page.locator('#section-detail')
  await d.locator('.facts').waitFor()
  await d.locator('.d-sub', { hasText: 'before tax' }).waitFor()
  return d
}
// Change one setting the way a person does: type it and leave the field.
async function setSetting(page, key, value) {
  const f = page.locator('#set_' + key)
  // The less used ones sit in a fold.
  await f.evaluate((e) => { const d = e.closest('details'); if (d) d.open = true })
  if (typeof value === 'boolean') await f.setChecked(value)
  else if ((await f.evaluate((e) => e.tagName)) === 'SELECT') await f.selectOption(value)
  else { await f.fill(value); await f.blur() }
  await page.locator('.toast.show', { hasText: 'Saved' }).waitFor()
}

module.exports = { openPlan, setSetting, bootApp, bootSynced, goTab, dialog, row, offerCard, openRow, accountPage, approveOpen, saved, fixture, localSeed, APP_URL, VIEWPORTS, FIXTURES }
