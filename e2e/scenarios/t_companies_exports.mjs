import fs from 'node:fs';
import { defaultSeed } from '../lib/fakeSupabase.mjs';

// Companies list page (/companies) end to end (demo + strict fake): nav item, rollup columns equal the company page,
// search / sort, a custom field column, duplicate scan dialog, CSV export header with the custom fields.
const VP = { width: 1900, height: 1600 };
const CO_TECH = 'c1000000-0000-4000-8000-000000000001';
const CO_DUPE_A = 'a1000000-0000-4000-8000-000000000001';
const CO_DUPE_B = 'b1000000-0000-4000-8000-000000000001';
const digits = (s) => String(s).replace(/[^0-9]/g, '');

/** Fake seed: valid-uuid companies (TechCorp + two duplicates "Dupe Industries") linked to deals. */
function seed() {
  const s = defaultSeed();
  const iso = (d) => new Date(Date.now() + d * 86400000).toISOString();
  const old = s.companies[0].id;
  s.companies[0].id = CO_TECH;
  s.deals.forEach(d => { if (d.company_id === old) d.company_id = CO_TECH; });
  s.companies.push(
    { id: CO_DUPE_A, name: 'Dupe Industries', domain: 'dupe.com', industry: 'Manufacturing', created_at: iso(-9), updated_at: iso(-9) },
    { id: CO_DUPE_B, name: 'DUPE INDUSTRIES', phone: '555-0100', created_at: iso(-8), updated_at: iso(-8) },
  );
  const d2 = s.deals.find(d => d.title === 'Marketing Automation Platform'); d2.company = 'DUPE INDUSTRIES'; d2.company_id = CO_DUPE_B;
  const d3 = s.deals.find(d => d.title === 'Cloud Infrastructure Setup'); d3.company = 'Dupe Industries'; d3.company_id = CO_DUPE_A;
  return s;
}

export default [{
  id: 'T', name: 'Companies list page and custom-field exports', async run(ctx) {
    const fake = ctx.fake(seed());
    const { page, context, log, shot } = await ctx.page({ fake, viewport: VP });
    const waitStore = async () => {
      await page.waitForFunction(() => !!window.__e2e, null, { timeout: 15000 });
      await page.waitForFunction(() => Object.keys(window.__e2e.deal.getState().deals).length > 0, null, { timeout: 15000 });
    };
    const rows = () => page.getByTestId('company-row');
    const names = () => rows().evaluateAll(els => els.map(e => e.querySelector('a')?.textContent));
    const gotoList = async () => { await page.goto('/companies'); await rows().first().waitFor({ timeout: 15000 }); };
    let techName = '';
    let expectedOpen = 0;

    await ctx.step('setup: company custom fields (text + rollup) via Data model', async () => {
      await page.goto('/settings/data-model');
      await page.getByRole('tab', { name: 'Companies' }).waitFor({ timeout: 15000 });
      await page.getByRole('tab', { name: 'Companies' }).click();
      const add = async (name, type, extra) => {
        await page.getByLabel('New field name').fill(name);
        await page.getByLabel('Field type').selectOption(type);
        if (extra) await extra();
        await page.getByRole('button', { name: /^Add field$/ }).click();
        await page.getByRole('row', { name: new RegExp(name) }).waitFor({ timeout: 8000 });
      };
      await add('Tier', 'text');
      await add('Open pipeline', 'rollup', async () => { await page.getByLabel('Rollup metric').selectOption('open_deal_value'); });
      if (ctx.mode !== 'fake') {
        await page.goto('/');
        await waitStore();
        await page.evaluate(async () => {
          const c = window.__e2e.company.getState();
          await c.create('Dupe Industries', { domain: 'dupe.com', industry: 'Manufacturing' });
          await c.create('Dupe Industries Ltd', { domain: 'www.dupe.com', phone: '555-0100' });
        });
      }
    });

    await ctx.step('nav: the Companies item opens the list', async () => {
      await page.goto('/contacts');
      await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Companies' }).click();
      await rows().first().waitFor({ timeout: 15000 });
      ctx.check(/\/companies$/.test(page.url()), 'nav link goes to /companies (' + page.url() + ')');
      ctx.check(await page.getByRole('heading', { name: 'Companies' }).count() >= 1, 'page heading');
      for (const col of ['Name', 'Domain', 'Industry', 'Owner', 'Contacts', 'Open deals', 'Open deal value', 'Won value', 'Last activity'])
        ctx.check(await page.getByRole('columnheader', { name: new RegExp(`${col}$`) }).count() === 1, `column ${col}`);
      await shot('list');
    });

    await ctx.step('rollup columns match the company page', async () => {
      await gotoList();
      await waitStore();
      await page.waitForTimeout(1000);
      const info = await page.evaluate(({ fakeMode, tech }) => {
        const st = window.__e2e.deal.getState();
        const d = st.deals[fakeMode ? '00000000-0000-4000-8000-000000000001' : 'deal-1'];
        const won = new Set(st.stages.filter(s => s.isWon).map(s => s.key)); const lost = new Set(st.stages.filter(s => s.isLost).map(s => s.key));
        const open = Object.values(st.deals).filter(x => !x.deletedAt && x.company?.trim().toLowerCase() === d.company.trim().toLowerCase() && !won.has(x.stage) && !lost.has(x.stage));
        return { name: d.company, openValue: open.reduce((s, x) => s + x.value, 0), openCount: open.length };
      }, { fakeMode: ctx.mode === 'fake' });
      techName = info.name; expectedOpen = info.openValue;
      const row = rows().filter({ hasText: techName }).first();
      await row.waitFor({ timeout: 10000 });
      const listOpen = await row.locator('[data-col="openValue"]').textContent();
      const listCount = await row.locator('[data-col="openDeals"]').textContent();
      ctx.check(digits(listOpen) === String(Math.round(expectedOpen)), `open deal value ${listOpen} equals ${expectedOpen}`);
      ctx.check(Number(listCount) === info.openCount, `open deals ${listCount} equals ${info.openCount}`);
      // enable the custom columns, then compare with the company page
      await page.getByRole('button', { name: 'Columns' }).click();
      await page.getByRole('checkbox', { name: 'Tier' }).check();
      await page.getByRole('checkbox', { name: 'Open pipeline' }).check();
      await page.keyboard.press('Escape');
      ctx.check(await page.getByRole('columnheader', { name: /Tier$/ }).count() === 1, 'custom field column Tier shown');
      const listRollup = (await row.locator('td').last().textContent()) ?? '';
      await row.getByRole('link', { name: techName }).click();
      await page.waitForURL(/\/companies\/.+/, { timeout: 10000 });
      const section = page.locator('section[aria-label="Custom fields"]');
      await section.getByText('Open pipeline').first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(1200);
      const label = await section.getByTestId('computed-open_pipeline').locator('[aria-label]').first().getAttribute('aria-label');
      ctx.check(digits(label) === digits(listRollup) && digits(label) === String(Math.round(expectedOpen)), `company page rollup (${label}) equals list column (${listRollup})`);
    });

    await ctx.step('search and sort', async () => {
      await gotoList();
      const total = await rows().count();
      await page.getByLabel('Search companies').fill('dupe');
      await page.waitForTimeout(300);
      const filtered = await names();
      ctx.check(filtered.length === 2 && filtered.every(n => /dupe/i.test(n)), `search narrows to the Dupe companies (${filtered})`);
      await page.getByLabel('Search companies').fill('');
      ctx.check(await rows().count() === total, 'clearing the search restores the list');
      await page.getByRole('button', { name: 'Sort by Name' }).click(); // already name asc -> desc
      const desc = await names();
      const sortedDesc = [...desc].sort((a, b) => b.localeCompare(a));
      ctx.check(JSON.stringify(desc) === JSON.stringify(sortedDesc), 'sorted by name descending');
      ctx.check(await page.getByRole('columnheader', { name: /Name$/ }).getAttribute('aria-sort') === 'descending', 'aria-sort reflects the direction');
      await page.getByRole('button', { name: 'Sort by Open deal value' }).click();
      const vals = (await rows().locator('[data-col="openValue"]').allTextContents()).map(digits).map(Number);
      ctx.check(vals.every((v, i) => i === 0 || vals[i - 1] <= v), `sorted by open deal value ascending (${vals.slice(0, 6)})`);
    });

    await ctx.step('duplicate scan dialog opens from the list', async () => {
      await gotoList();
      await page.getByRole('button', { name: /Find duplicate companies/ }).click();
      const dlg = page.getByRole('dialog', { name: 'Find duplicate companies' });
      await dlg.getByTestId('duplicate-group').first().waitFor({ timeout: 10000 });
      ctx.check(await dlg.getByTestId('duplicate-group').count() >= 1, 'scan lists the duplicate group');
      await shot('duplicates');
      await dlg.getByRole('button', { name: 'Close' }).last().click();
    });

    await ctx.step('CSV export of the filtered rows has the custom field headers', async () => {
      await gotoList();
      await page.getByLabel('Search companies').fill('dupe');
      await page.getByRole('button', { name: 'Export' }).click();
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }),
        page.getByRole('menuitem', { name: 'CSV' }).click(),
      ]);
      const text = fs.readFileSync(await download.path(), 'utf8').replace(/^﻿/, '');
      const lines = text.split(/\r?\n/).filter(Boolean);
      ctx.check(/Tier/.test(lines[0]) && /Open pipeline/.test(lines[0]), `CSV header has the custom fields: ${lines[0].slice(-40)}`);
      ctx.check(lines.length === 3 && lines.slice(1).every(l => /dupe/i.test(l)), `only the filtered rows are exported (${lines.length - 1})`);
      await shot('exported');
    });

    const errs = ctx.errs(log);
    ctx.check(log.pageErrors.length === 0, 'no page errors: ' + log.pageErrors[0]);
    ctx.check(errs.filter(e => !/^REQ /.test(e)).length === 0, 'no console errors: ' + errs[0]);
    await context.close();
  },
}];
