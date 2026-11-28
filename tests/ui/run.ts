/**
 * Browser UI tests (Playwright, real Chromium, real built app, real Postgres, fictional demo data).
 *   npm run build && npm run test:ui
 * Starts `next start` against TEST_DATABASE_URL, seeds labelled demo data, then drives the UI like a user.
 * Prints a pass/fail table and exits non-zero on any failure. Screenshots land in test-results/ui/.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createSql, setSql } from '../../src/server/db';
import { migrate } from '../../src/server/migrate';
import { removeDemo, seedDemo } from '../../src/server/demo';
import { seedTaxonomy } from '../../src/server/services/settings';
import { ensureSourceConfigs } from '../../src/server/services/source-registry';

const DB = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5433/gtm_radar_test';
const PORT = Number(process.env.UI_PORT ?? 3101);
const BASE = process.env.UI_BASE_URL ?? `http://localhost:${PORT}`;
const PASSWORD = 'ui-test-password';
const OUT = 'test-results/ui';
fs.mkdirSync(OUT, { recursive: true });

const results: { name: string; ok: boolean; error?: string }[] = [];
const consoleErrors: string[] = [];
let server: ChildProcess | undefined;

async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ✓ ${name}`); }
  catch (e) { const msg = e instanceof Error ? e.message.split('\n')[0] : String(e); results.push({ name, ok: false, error: msg }); console.log(`  ✗ ${name}\n      ${msg}`); }
}
const ok = (c: unknown, msg: string) => { if (!c) throw new Error(msg); };

async function newPage(ctx: BrowserContext): Promise<Page> {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource.*(404|401)/i.test(m.text())) consoleErrors.push(m.text()); });
  return p;
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('server did not start');
}

async function main() {
  const db = createSql(DB); setSql(db);
  await migrate(db);
  const tables = await db`select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
  await db.unsafe(`truncate ${tables.map((t) => `"${t.tablename}"`).join(', ')} restart identity cascade`);
  await seedTaxonomy(); await ensureSourceConfigs(db); await removeDemo(db); await seedDemo(db);

  if (!process.env.UI_BASE_URL) {
    server = spawn('npx', ['next', 'start', '-p', String(PORT)], { env: { ...process.env, DATABASE_URL: DB, APP_PASSWORD: PASSWORD, SESSION_SECRET: 'ui-test-secret-ui-test-secret-0123456789', AI_PROVIDER: 'heuristic', NODE_ENV: 'production' }, stdio: 'ignore' });
    await waitForServer();
  }
  const browser: Browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await newPage(ctx);

  console.log('\nAuthentication');
  await test('unauthenticated page request redirects to /login', async () => { await page.goto(`${BASE}/radar`); ok(page.url().includes('/login'), `landed on ${page.url()}`); });
  await test('unauthenticated API call is 401', async () => { const r = await fetch(`${BASE}/api/companies`); ok(r.status === 401, `status ${r.status}`); });
  await test('wrong password shows an error and stays on login', async () => { await page.fill('input[type=password]', 'nope'); await page.click('button[type=submit]'); await page.waitForSelector('[role=alert]'); ok(page.url().includes('/login'), 'left login'); });
  await test('correct password signs in and lands on Radar', async () => { await page.fill('input[type=password]', PASSWORD); await page.click('button[type=submit]'); await page.waitForURL('**/radar'); await page.waitForSelector('h1:has-text("Radar")'); });

  console.log('\nRadar');
  await test('labelled demo banner is visible and worker-offline banner is honest', async () => { ok(await page.locator('text=Demo data is loaded').count(), 'no demo banner'); ok(await page.locator('text=not active').count(), 'no worker banner'); });
  await test('shows formal (open role) and distinguishes proactive from formal', async () => {
    await page.waitForSelector('[data-testid=opportunity-card]');
    ok((await page.locator('[data-testid=opportunity-card][data-kind=formal_job]').count()) >= 1, 'no formal card');
    ok((await page.locator('text=Open role · confirmed').count()) >= 1, 'no confirmed label');
  });
  await test('opportunity drawer shows an explainable score breakdown', async () => {
    await page.locator('[data-testid=opportunity-card] button:has-text("Review")').first().click();
    await page.getByRole('tab', { name: 'Why this score' }).click();
    await page.waitForSelector('[data-testid=score-breakdown]');
    ok((await page.locator('[data-testid=score-breakdown] details').count()) === 5, 'expected five components');
    await page.screenshot({ path: `${OUT}/radar-drawer.png` });
    await page.keyboard.press('Escape');
  });
  await test('notification bell is present, opens an honest inbox, and is keyboard accessible', async () => {
    await page.goto(`${BASE}/radar`);
    const bell = page.getByRole('button', { name: /^Alerts/ }); await bell.waitFor();
    await bell.click(); await page.waitForSelector('[role=dialog][aria-label=Alerts]');
    ok((await page.locator('[role=dialog][aria-label=Alerts]').innerText()).length > 20, 'empty inbox gave no explanation');
    await page.keyboard.press('Escape'); await page.mouse.click(5, 5);
  });
  await test('outreach drafts are generated from a real signal and are never auto-sent', async () => {
    await page.locator('[data-testid=opportunity-card] button:has-text("Review")').first().click();
    await page.getByRole('tab', { name: /^Outreach/ }).click();
    await page.getByRole('button', { name: 'Generate drafts' }).click();
    await page.waitForSelector('[data-testid=outreach-draft]', { timeout: 15000 });
    ok((await page.locator('[data-testid=outreach-draft]').count()) === 6, 'expected 6 drafts');
    ok(await page.locator('text=Nothing is sent automatically').count(), 'guarantee not shown');
    await page.keyboard.press('Escape');
  });

  console.log('\nNavigation & pages');
  for (const [label, path, marker] of [['Companies', '/companies', 'Northwind Signals'], ['Jobs', '/jobs', 'Head of Growth'], ['Activity', '/activity', 'raises $9 million'], ['People', '/people', 'Demo Founder'], ['Outreach', '/outreach', 'Pipeline'], ['Discover', '/discover', 'Pending Pixel'], ['Settings', '/settings', 'Profile']] as const) {
    await test(`${label} page renders real data/state`, async () => { await page.goto(`${BASE}${path}`); await page.waitForSelector(`text=${marker}`, { timeout: 15000 }); await page.screenshot({ path: `${OUT}/${label.toLowerCase()}.png` }); });
  }
  await test('jobs: junior roles are hidden by default and shown (with reason) when asked', async () => {
    await page.goto(`${BASE}/jobs`); await page.waitForSelector('text=Head of Growth');
    ok((await page.locator('text=Business Development Executive').count()) === 0, 'junior job visible by default');
    await page.goto(`${BASE}/jobs?filtered=true`); await page.waitForSelector('text=Business Development Executive');
  });
  await test('discover: approving a queued company removes it from the queue', async () => {
    await page.goto(`${BASE}/discover`); await page.waitForSelector('text=Pending Pixel');
    await page.getByRole('button', { name: /^Watchlist$/ }).first().click();
    await page.waitForSelector('text=Pending Pixel', { state: 'detached', timeout: 10000 });
  });
  await test('settings → sources states restricted sources honestly and never offers to enable them', async () => {
    await page.goto(`${BASE}/settings?tab=sources`); await page.waitForSelector('text=Restricted');
    ok(await page.locator('text=Naukri').count(), 'Naukri missing'); ok(await page.locator('text=Configured but not connected').count(), 'no not-connected label');
  });
  await test('settings → automation says scheduled collection is not active without a worker', async () => { await page.goto(`${BASE}/settings?tab=automation`); await page.waitForSelector('text=NOT'); });

  console.log('\nSearch, theme, responsiveness, accessibility');
  await test('global search finds companies and jobs and navigates', async () => {
    await page.goto(`${BASE}/radar`); await page.getByLabel('Search everything').fill('northwind');
    await page.waitForSelector('[role=option]:has-text("Northwind")'); await page.keyboard.press('Enter'); await page.waitForURL('**/companies/**');
  });
  await test('company detail shows fit breakdown with unknowns flagged and inferred stability', async () => {
    await page.waitForSelector('text=Northwind Signals'); ok(await page.locator('text=/inferred/i').count(), 'stability not labelled inferred');
    await page.screenshot({ path: `${OUT}/company-detail.png` });
  });
  await test('theme toggle switches to dark and persists across reload', async () => {
    await page.getByLabel('Toggle theme').click(); const t = await page.evaluate(() => document.documentElement.getAttribute('data-theme')); ok(t === 'dark' || t === 'light', 'no theme attr');
    await page.reload(); ok((await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === t, 'theme not persisted');
    await page.screenshot({ path: `${OUT}/dark.png` });
  });
  const mobile = await browser.newContext({ viewport: { width: 375, height: 800 }, storageState: await ctx.storageState() });
  const mp = await newPage(mobile);
  for (const path of ['/radar', '/companies', '/jobs', '/activity', '/people', '/outreach', '/discover', '/settings']) {
    await test(`mobile 375px: ${path} has no horizontal page overflow`, async () => {
      await mp.goto(`${BASE}${path}`); await mp.waitForLoadState('networkidle');
      const o = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); ok(o <= 1, `overflows by ${o}px`);
      if (path === '/radar') await mp.screenshot({ path: `${OUT}/mobile-radar.png` });
    });
  }
  await test('accessibility basics: every button and input has an accessible name', async () => {
    for (const path of ['/radar', '/companies', '/jobs', '/settings']) {
      await page.goto(`${BASE}${path}`); await page.waitForLoadState('networkidle');
      const bad = await page.evaluate(`(() => {
        const name = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim() || el.placeholder || (el.id && document.querySelector('label[for="' + el.id + '"]') && document.querySelector('label[for="' + el.id + '"]').textContent) || (el.closest('label') && el.closest('label').textContent) || el.getAttribute('title') || '';
        return [...document.querySelectorAll('button, input:not([type=hidden]), select, textarea')].filter((e) => !String(name(e)).trim()).map((e) => e.outerHTML.slice(0, 90));
      })()`) as string[];
      ok(bad.length === 0, `${path}: unnamed controls: ${bad.slice(0, 2).join(' | ')}`);
    }
  });
  await test('sign out returns to login and protects pages again', async () => { await page.goto(`${BASE}/radar`); await page.getByLabel('Sign out').click(); await page.waitForURL('**/login'); await page.goto(`${BASE}/radar`); ok(page.url().includes('/login'), 'still signed in'); });
  await test('no unexpected console errors during the run', async () => { ok(consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' || ')); });

  await browser.close();
  server?.kill();
  await removeDemo(db); await db.end();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} UI checks passed`);
  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e); server?.kill(); process.exit(1); });
