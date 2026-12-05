const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab } = require('./support/boot')

// Paycheck batches (Isaiah, Dec 5): an account that needs direct deposit opens
// on the day its deposit is set up, and the deposit joins the next paycheck it
// can (the first payday 21 days or more after opening). Payroll only takes
// "starting today" changes, so each deposit is one amount every paycheck until
// the total is in. No new direct-deposit account opens while an earlier one's
// first paycheck hasn't posted. The one exception is fixed: an offer that ends
// before any paycheck can take its deposit opens early, and the plan says so.
// Fixture paydays: $2,000 every 14 days (12/18/26, 01/01/27, 01/15/27, ...).
// Numbers worked out with the app's own code for today, 11/26/26.

const FIX = path.join(__dirname, 'fixtures', 'db')
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'))
const base = { status: 'backlog', person: null, requiresMultipleDeposits: false, nbDeposits: null, minBalance: null, minBalDays: null,
  additionalRequirements: 'Direct deposit', fee: { monthly: 0, graceMonths: 0, avoid: [] }, notes: '', source: null, daysToCompleteReq: 90 }

async function boot(page, offers, extra = {}) {
  const config = { ...load('config.json'), ...extra }
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, { seed: {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/accounts.json': '[]',
    'bb_local_db/offers.json': JSON.stringify(offers),
  } })
}

// Every rule above, checked on the plan the app works out in the page.
async function planProblems(page) {
  return page.evaluate(async () => {
    const R = await import('/static/bank-bonus/rules.js')
    const P = await import('/static/bank-bonus/paycheck.js')
    const plan = R.buildPlan('2026-11-26')
    const bad = []
    const name = (x) => `${x.offer.institution} (${x.person}) ${x.open}`
    const dd = plan.items.filter((x) => !R.isBusinessOffer(x.offer) && x.offer.directDepositTotal > 0)
    const use = {}
    dd.forEach((x) => {
      const d = x.deps
      if (!d.length) { bad.push(name(x) + ': no deposits'); return }
      if (!x.early && d[0].payrollDate !== R.ddTarget(x.open)) bad.push(name(x) + ': first deposit ' + d[0].payrollDate + ', not the paycheck it joins')
      if (!x.early && !x.batch) bad.push(name(x) + ': not marked as a batch')
      if (x.early && !(x.offer.expires && x.open <= x.offer.expires)) bad.push(name(x) + ': opens early with no end date to justify it')
      if (P.paycheckDates(d[0].payrollDate, d.length).join() !== d.map((y) => y.payrollDate).join()) bad.push(name(x) + ': deposits skip a paycheck')
      if (d.some((y, i) => i < d.length - 1 && Math.abs(y.amount - d[0].amount) > 0.005)) bad.push(name(x) + ': deposit amount changes')
      if (Math.abs(d[d.length - 1].amount - d[0].amount) >= 1) bad.push(name(x) + ': last deposit differs by a dollar or more')
      if (Math.abs(d.reduce((s, y) => s + y.amount, 0) - x.offer.directDepositTotal) > 0.005) bad.push(name(x) + ': deposits miss the total')
      d.forEach((y) => { use[y.payrollDate] = (use[y.payrollDate] || 0) + y.amount })
    })
    Object.entries(use).forEach(([day, amt]) => { if (amt > P.paycheckAmountOn(day) + 0.005) bad.push(day + ': paycheck over-used, ' + amt) })
    const batch = dd.filter((x) => x.batch)
    batch.forEach((a) => batch.forEach((b) => {
      if (a.open < b.open && a.deps[0].payrollDate >= b.open) bad.push(name(b) + ' opens before ' + name(a) + "'s paycheck posts")
    }))
    return { bad, n: plan.items.length, early: plan.items.filter((x) => x.early).map(name),
      batches: [...new Set(batch.map((x) => x.open + '>' + x.deps[0].payrollDate))] }
  })
}

const scenario = [
  { ...base, id: 'o_a', institution: 'Alpha Bank', bonus: 400, directDepositTotal: 2000, expires: '2026-11-30' },
  { ...base, id: 'o_b', institution: 'Beta Bank', bonus: 300, directDepositTotal: 2000, expires: '2026-12-10' },
  { ...base, id: 'o_c', institution: 'Gamma Bank', bonus: 200, directDepositTotal: 0, additionalRequirements: '10 debit card purchases' },
  { ...base, id: 'o_d', institution: 'Delta Bank', bonus: 250, directDepositTotal: 1000 },
]

test('direct-deposit accounts open together, and the next ones wait for that paycheck to post', async ({ page }, testInfo) => {
  const { errors } = await boot(page, scenario, { people: ['Me'] })
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  const items = page.locator('.modal-card .plan-item')
  await expect(items).toHaveCount(4)
  // Alpha takes all of the 12/18 paycheck. Gamma has no deposit, so it opens today too.
  await expect(items.nth(0)).toContainText('11/26/26 · Alpha Bank (Me)')
  await expect(items.nth(0)).toContainText('Paycheck deposits: 12/18/26 $2,000')
  await expect(items.nth(1)).toContainText('11/26/26 · Gamma Bank (Me)')
  // Beta ends 12/10, before the 12/18 paycheck posts, so it's the one exception.
  await expect(items.nth(2)).toContainText('12/10/26 · Beta Bank (Me)')
  await expect(items.nth(2)).toContainText('Paycheck deposits: 01/01/27 $2,000')
  await expect(items.nth(2)).toContainText("Opens while an earlier account's first paycheck is still to come, because the offer ends 12/10/26")
  // Delta has no end date, so it waits for the 12/18 paycheck and opens the day after.
  await expect(items.nth(3)).toContainText('12/19/26 · Delta Bank (Me)')
  await expect(items.nth(3)).toContainText('Paycheck deposits: 01/15/27 $1,000')
  await expect(items.nth(3)).not.toContainText('Opens')
  await testInfo.attach('paycheck-batches.png', { body: await page.screenshot(), contentType: 'image/png' })
  const p = await planProblems(page)
  expect(p.bad).toEqual([])
  expect(p.early).toEqual(['Beta Bank (Me) 2026-12-10'])
  expect(errors).toEqual([])
})

test('with no end date, the offer waits for a paycheck instead of opening early', async ({ page }) => {
  const { errors } = await boot(page, scenario.map((o) => o.id === 'o_b' ? { ...o, expires: null } : o), { people: ['Me'] })
  const p = await planProblems(page)
  expect(p.bad).toEqual([])
  expect(p.early).toEqual([])
  // Beta opens 12/19 and fills the 01/15 paycheck; Delta waits for that one to post.
  expect(p.batches).toEqual(['2026-11-26>2026-12-18', '2026-12-19>2027-01-15', '2027-01-16>2027-02-12'])
  expect(errors).toEqual([])
})

test('a deposit too big for one paycheck is the same amount on each paycheck until it is in', async ({ page }) => {
  const { errors } = await boot(page, [{ ...base, id: 'o_s', institution: 'Split Bank', bonus: 500, directDepositTotal: 3000 }], { people: ['Me'] })
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  await expect(page.locator('.modal-card .plan-item').first()).toContainText('Paycheck deposits: $1,500 a paycheck, 12/18/26 to 01/01/27 (2 paychecks)')
  expect((await planProblems(page)).bad).toEqual([])
  expect(errors).toEqual([])
})

// A fuller mix for two people: deposits of every size, a split the terms ask
// for, an offer with no deposit, a held balance and two that end soon.
const mix = [
  { ...base, id: 'o1', institution: 'One Bank', bonus: 400, directDepositTotal: 1500 },
  { ...base, id: 'o2', institution: 'Two Bank', bonus: 350, directDepositTotal: 3000, nbDeposits: 3 },
  { ...base, id: 'o3', institution: 'Three Bank', bonus: 300, directDepositTotal: 1000, expires: '2027-01-20' },
  { ...base, id: 'o4', institution: 'Four Bank', bonus: 250, directDepositTotal: 500, requiresMultipleDeposits: true, daysToCompleteReq: 60 },
  { ...base, id: 'o5', institution: 'Five Bank', bonus: 200, directDepositTotal: 0, additionalRequirements: '10 debit card purchases' },
  { ...base, id: 'o6', institution: 'Six Bank', bonus: 450, directDepositTotal: 4000, daysToCompleteReq: 120 },
  { ...base, id: 'o7', institution: 'Seven Bank', bonus: 150, directDepositTotal: 250, expires: '2026-12-05' },
  { ...base, id: 'o8', institution: 'Eight Bank', bonus: 300, directDepositTotal: 0, minBalance: 5000, minBalDays: 90, additionalRequirements: 'Keep $5,000 for 90 days' },
]

for (const optimize of ['now', 'long']) {
  test(`the ${optimize === 'now' ? 'most cash now' : '36-month'} plan keeps every paycheck rule for a mix of offers`, async ({ page }) => {
    const { errors } = await boot(page, mix, { plan: { optimize } })
    const p = await planProblems(page)
    expect(p.bad).toEqual([])
    expect(p.n).toBeGreaterThan(10)
    // Opening early stays rare: only the two that end soon (Seven 12/05/26 and
    // Three 01/20/27) ever do, when the paychecks they could join are taken.
    expect(p.early.length).toBeLessThanOrEqual(4)
    expect(p.early.every((x) => /^(Seven|Three) Bank/.test(x))).toBe(true)
    expect(errors).toEqual([])
  })
}
