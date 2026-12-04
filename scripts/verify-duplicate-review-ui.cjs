// Run only inside verify-landing-integrations.mjs's disposable synthetic fixture.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const { chromium } = process.env.CRM_UI_NODE_MODULES
  ? require(path.join(process.env.CRM_UI_NODE_MODULES, 'playwright')) : require('playwright');
const root = path.resolve(__dirname, '..');
const { PrismaClient } = createRequire(path.join(root, 'backend/package.json'))('@prisma/client');
const url = new URL(process.env.CRM_UI_TEST_DATABASE_URL ?? '');
assert(['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/starter_test');
assert(/^landing_test_[a-f0-9]{16}$/.test(url.searchParams.get('schema')));
const web = 'http://localhost:3340';
const db = new PrismaClient({ datasources: { db: { url: url.href } } });

(async () => {
  let browser;
  try {
    const source = await db.leadSource.findFirstOrThrow({ where: { code: 'LANDING_IP' } });
    const seller = await db.user.findUniqueOrThrow({ where: { email: 'seller-a@example.test' } });
    const phone = '+5491123456800';
    const leads = [];
    for (let index = 0; index < 12; index++) leads.push(await db.lead.create({ data: {
      name: `Duplicado UI ${index}`, phone, phoneKey: phone, sourceId: source.id,
      assignedToId: seller.id, email: `ui-${index}@example.test`,
    } }));
    const inquiries = [];
    for (let index = 0; index < 3; index++) inquiries.push(await db.landingSubmission.create({ data: {
      landing: 'infoprepaga', submissionId: randomUUID(), requestHash: 'synthetic-ui',
      controllerId: 'synthetic-controller', formId: 'modal', privacyVersion: 'synthetic-v1',
      consent: true, payload: { name: `Consulta UI ${index}`, phone, email: 'ui-inquiry@example.test' },
      sourceId: source.id, phoneKey: phone, reviewStatus: 'PENDING', needsReview: true,
    } }));
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const login = await context.request.post(`${web}/api/auth/login`, { headers: { Origin: web }, data: {
      email: 'admin@example.test', password: 'Synthetic-local-test-password-2026',
    } });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${web}/leads`);
    async function openManual() {
      await page.getByRole('button', { name: 'Nuevo lead', exact: true }).click();
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Nuevo lead', exact: true }) });
      await dialog.getByLabel('Nombre', { exact: true }).fill('Nuevo UI sintético');
      await dialog.getByLabel('Teléfono', { exact: true }).fill('011 15 2345-6800');
      await dialog.getByLabel('Correo', { exact: true }).fill('manual-ui@example.test');
      return dialog;
    }
    let dialog = await openManual();
    await dialog.getByRole('button', { name: 'Guardar lead', exact: true }).click();
    const heading = dialog.getByRole('heading', { name: 'Revisar teléfono duplicado' });
    await heading.waitFor();
    assert(await heading.evaluate((node) => node === document.activeElement));
    await dialog.getByText('12 leads con el mismo teléfono', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Siguiente', exact: true }).click();
    await dialog.getByText('Página 2 · 12 registros', { exact: true }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: /^Ver ficha de/ }).count(), 2);
    const openProfile = dialog.getByRole('button', { name: /^Ver ficha de/ }).first();
    const leadName = (await openProfile.getAttribute('aria-label')).replace('Ver ficha de ', '');
    await openProfile.click();
    const profile = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: leadName, exact: true }) });
    await profile.waitFor();
    await page.keyboard.press('Escape');
    await profile.waitFor({ state: 'hidden' });
    await page.screenshot({ path: path.join(root, '.starter-tools/duplicate-review-desktop.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
    await page.screenshot({ path: path.join(root, '.starter-tools/duplicate-review-mobile.png'), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'Volver al formulario', exact: true }).click();
    assert.equal(await dialog.getByLabel('Nombre', { exact: true }).inputValue(), 'Nuevo UI sintético');
    assert.equal(await dialog.getByLabel('Teléfono', { exact: true }).inputValue(), '011 15 2345-6800');
    await dialog.getByRole('button', { name: 'Guardar lead', exact: true }).click();
    await heading.waitFor();
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    assert.equal(await db.lead.count({ where: { phoneKey: phone } }), 12);
    dialog = await openManual();
    await dialog.getByRole('button', { name: 'Guardar lead', exact: true }).click();
    await dialog.getByRole('button', { name: 'Crear igualmente', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await db.lead.count({ where: { phoneKey: phone } }), 13);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: /^Revisar consultas duplicadas/ }).click();
    const reviewDialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /Consultas duplicadas pendientes|Comparar consulta duplicada/ }) });
    for (const [index, decision] of ['MERGE', 'CREATE', 'DISCARD'].entries()) {
      await reviewDialog.getByRole('button', { name: `Comparar y decidir sobre Consulta UI ${index}`, exact: true }).click();
      await reviewDialog.getByText(`${index === 2 ? 14 : 13} leads con el mismo teléfono`, { exact: true }).waitFor();
      if (decision === 'MERGE') {
        await reviewDialog.getByRole('button', { name: 'Elegir para sumar consulta', exact: true }).first().click();
        await reviewDialog.getByRole('button', { name: 'Sumar consulta al lead elegido', exact: true }).click();
      } else await reviewDialog.getByRole('button', { name: decision === 'CREATE' ? 'Crear otro lead' : 'Descartar consulta', exact: true }).click();
      await page.getByRole('heading', { name: 'Consultas duplicadas pendientes', exact: true }).waitFor();
    }
    assert.deepEqual((await db.landingSubmission.findMany({ where: { id: { in: inquiries.map((row) => row.id) } } }))
      .map((row) => row.reviewStatus).sort(), ['CREATED', 'DISCARDED', 'MERGED']);
    assert.deepEqual(errors, []);
    console.log('PASS: duplicate comparison, every page, profile opening/Escape, retained form, cancellation, manual confirmation, three landing decisions, desktop/mobile overflow, no browser errors.');
  } finally {
    if (browser) await browser.close();
    await db.$disconnect();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
