// Built NestJS + Next.js + browser; only a disposable local starter_test is accepted.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawn, execFileSync } = require('node:child_process');
const { cpSync } = require('node:fs');
const { randomUUID, randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const backendRequire = createRequire(path.join(root, 'backend/package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const bcrypt = backendRequire('bcrypt');
const url = new URL(process.env.CRM_TEST_DATABASE_URL ?? '');
assert(['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/starter_test');
url.searchParams.set('schema', `task_notes_ui_${randomBytes(8).toString('hex')}`);
const databaseUrl = url.href;
const web = 'http://localhost:3333';
const api = 'http://127.0.0.1:3334';
const children = [];
function start(file, cwd, env) {
  const child = spawn(process.execPath, [file], { cwd: path.join(root, cwd), env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { logs = (logs + chunk).slice(-6000); });
  children.push(child);
  return { child, logs: () => logs };
}
async function ready(target, server) {
  for (let i = 0; i < 100; i++) {
    if (server.child.exitCode !== null) throw new Error(server.logs());
    try { if ((await fetch(target)).ok) return; } catch { /* starting */ }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(server.logs());
}
(async () => {
  let db, browser;
  try {
    execFileSync(process.execPath, [backendRequire.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: path.join(root, 'backend'), env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'pipe' });
    db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const role = await db.role.create({ data: { name: 'ADMIN' } });
    const password = 'Synthetic-task-notes-2026';
    const actor = await db.user.create({ data: { email: 'task-browser@example.test', password: await bcrypt.hash(password, 4), firstName: 'Prueba', roles: { create: { roleId: role.id } } } });
    const source = await db.leadSource.findFirstOrThrow();
    const lead = await db.lead.create({ data: { name: 'Lead notas sintéticas', email: `${randomUUID()}@example.test`, sourceId: source.id, assignedToId: actor.id } });
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
    const task = await db.commercialTask.create({ data: { title: 'Tarea de prueba vinculada', contact: lead.name, leadId: lead.id, ownerId: actor.id, dueAt: new Date(`${day}T15:00:00Z`), duration: 60 } });
    const standalone = await db.commercialTask.create({ data: { title: 'Tarea sin lead sintética', contact: 'Contacto independiente', ownerId: actor.id, dueAt: new Date(`${day}T17:00:00Z`), duration: 30 } });
    const backend = start('dist/main.js', 'backend', { NODE_ENV: 'test', PORT: '3334', DATABASE_URL: databaseUrl, JWT_ACCESS_SECRET: randomBytes(32).toString('hex'), CORS_ORIGIN: web });
    await ready(`${api}/ready`, backend);
    cpSync(path.join(root, 'frontend/.next/static'), path.join(root, 'frontend/.next/standalone/.next/static'), { recursive: true });
    cpSync(path.join(root, 'frontend/public'), path.join(root, 'frontend/.next/standalone/public'), { recursive: true });
    const frontend = start('.next/standalone/server.js', 'frontend', { NODE_ENV: 'production', PORT: '3333', HOSTNAME: '127.0.0.1', BACKEND_URL: api, APP_ORIGIN: web });
    await ready(`${web}/api/health`, frontend);
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const auth = await context.request.post(`${web}/api/auth/login`, { headers: { Origin: web }, data: { email: actor.email, password } });
    assert.equal(auth.status(), 200);
    const denied = await context.request.post(`${web}/api/crm/tasks/${task.id}/notes`, { headers: { Origin: 'https://untrusted.invalid' }, data: { text: 'No autorizada' } });
    assert.equal(denied.status(), 403);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${web}/followups`);
    const calendar = page.getByRole('region', { name: 'Calendario de tareas' });
    await calendar.locator('.calendar-event').filter({ hasText: 'Tarea de prueba vinculada' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('heading', { name: task.title, exact: true }).waitFor();
    await dialog.getByLabel('Nueva nota · notas de la tarea', { exact: true }).fill('Nota propia de la tarea\nSegunda línea');
    await dialog.getByRole('button', { name: 'Guardar nota en la tarea', exact: true }).click();
    await dialog.getByRole('list', { name: 'Notas de la tarea', exact: true }).getByText('Nota propia de la tarea', { exact: false }).waitFor();
    assert.equal(await db.leadNote.count({ where: { leadId: lead.id } }), 0);
    await dialog.getByLabel('Nueva nota · notas del lead', { exact: true }).fill('Nota propia del lead');
    await dialog.getByRole('button', { name: 'Guardar nota en el lead', exact: true }).click();
    await dialog.getByRole('list', { name: 'Notas del lead', exact: true }).getByText('Nota propia del lead', { exact: true }).waitFor();
    assert.equal(await db.taskNote.count({ where: { taskId: task.id } }), 1);
    await dialog.getByRole('button', { name: 'Completar tarea', exact: true }).click();
    await dialog.getByRole('button', { name: 'Reactivar tarea', exact: true }).waitFor();
    assert((await db.commercialTask.findUniqueOrThrow({ where: { id: task.id } })).completedAt);
    await dialog.getByRole('button', { name: 'Reactivar tarea', exact: true }).click();
    await dialog.getByRole('button', { name: 'Completar tarea', exact: true }).waitFor();
    assert.equal((await db.commercialTask.findUniqueOrThrow({ where: { id: task.id } })).completedAt, null);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 390, height: 844 });
    await calendar.locator('.calendar-event').filter({ hasText: standalone.title }).click();
    await dialog.getByText('Esta tarea no tiene un lead vinculado.', { exact: false }).waitFor();
    assert.equal(await dialog.getByLabel('Nueva nota · notas del lead', { exact: true }).count(), 0);
    await dialog.getByLabel('Nueva nota · notas de la tarea', { exact: true }).fill('Nota independiente');
    await dialog.getByRole('button', { name: 'Guardar nota en la tarea', exact: true }).click();
    await dialog.getByRole('list', { name: 'Notas de la tarea', exact: true }).getByText('Nota independiente', { exact: true }).waitFor();
    const box = await dialog.boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= 391, 'Dialog stays within mobile viewport');
    await dialog.evaluate((element) => { element.scrollTop = 0; });
    await page.screenshot({ path: path.join(root, '.starter-tools/task-notes-mobile.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await calendar.getByRole('tab', { name: 'Mes', exact: true }).click();
    await calendar.locator('.calendar-month-event').filter({ hasText: lead.name }).click();
    await dialog.getByRole('heading', { name: task.title, exact: true }).waitFor();
    await dialog.getByRole('list', { name: 'Notas de la tarea', exact: true }).getByText('Nota propia de la tarea', { exact: false }).waitFor();
    await page.screenshot({ path: path.join(root, '.starter-tools/task-notes-desktop.png'), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'Editar tarea', exact: true }).click();
    await page.getByRole('heading', { name: 'Editar tarea', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('heading', { name: task.title, exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: production builds, real migration, authenticated BFF/CSRF, calendar week/month, separate task/lead notes, persistence, complete/reactivate, editing, Escape and mobile/desktop layout; no page errors.');
  } finally {
    if (browser) await browser.close();
    for (const child of children.reverse()) {
      child.kill();
      await new Promise((resolve) => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
    }
    if (db) await db.$disconnect();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
