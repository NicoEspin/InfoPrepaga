// Synthetic data and runtime checks, restricted to the disposable rehearsal stack.
const assert = require("node:assert/strict");
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcrypt");
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.DEPLOY_REHEARSAL, "true");
assert.equal(url.hostname, "postgres");
assert.equal(url.pathname, "/starter_test");
const db = new PrismaClient();
const mode = process.argv[2];
const api = "http://api:3001";
const web = "http://web:3000";
const ids = {
  admin: "10000000-0000-4000-8000-000000000001",
  seller: "10000000-0000-4000-8000-000000000002",
  other: "10000000-0000-4000-8000-000000000003",
  quoted: "20000000-0000-4000-8000-000000000001",
  current: "20000000-0000-4000-8000-000000000002",
  unknown: "20000000-0000-4000-8000-000000000003",
  source: "30000000-0000-4000-8000-000000000001",
};
const password = "Synthetic-rehearsal-only-2026";
const month = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Argentina/Buenos_Aires",
  year: "numeric",
  month: "2-digit",
}).format(new Date());
const previousStart = new Date(month + "-01T12:00:00Z");
previousStart.setUTCMonth(previousStart.getUTCMonth() - 1);
const previousMonth = previousStart.toISOString().slice(0, 7);
async function call(path, expected, token, body, method = "GET") {
  const started = Date.now();
  const response = await fetch(api + path, {
    method,
    headers: {
      ...(token && { Authorization: "Bearer " + token }),
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, expected, path + " HTTP " + response.status);
  const result = await response.json();
  return { body: result, elapsedMs: Date.now() - started };
}
async function login(id) {
  return (
    await call(
      "/auth/login",
      200,
      null,
      { email: id + "@rehearsal.example.test", password },
      "POST",
    )
  ).body.accessToken;
}
async function seed() {
  const size = Number(process.env.REHEARSAL_LEADS ?? 50000);
  assert(Number.isInteger(size) && size >= 1000 && size <= 1000000);
  for (const name of ["ADMIN", "VENDEDOR"])
    await db.role.create({ data: { name } });
  const hash = await bcrypt.hash(password, 4);
  for (const [name, role] of [
    ["admin", "ADMIN"],
    ["seller", "VENDEDOR"],
    ["other", "VENDEDOR"],
  ]) {
    const r = await db.role.findUniqueOrThrow({ where: { name: role } });
    await db.user.create({
      data: {
        id: ids[name],
        email: name + "@rehearsal.example.test",
        password: hash,
        firstName: "Cuenta",
        lastName: "Sintetica",
        roles: { create: { roleId: r.id } },
      },
    });
  }
  await db.leadSource.create({
    data: { id: ids.source, code: "REHEARSAL", name: "Origen sintetico" },
  });
  for (let offset = 0; offset < size; offset += 1000) {
    const rows = Array.from(
      { length: Math.min(1000, size - offset) },
      (_, index) => ({
        name: "Contacto sintetico " + (offset + index),
        email: "contact-" + (offset + index) + "@rehearsal.example.test",
        sourceId: ids.source,
        assignedToId: ids.seller,
        autoAssignmentEligible: false,
        createdAt: previousStart,
        commercialStartedAt: previousStart,
        commercialStage: [
          "NEW",
          "CONTACTED",
          "FOLLOW_UP",
          "PROPOSAL",
          "CLOSED",
        ][(offset + index) % 5],
      }),
    );
    await db.lead.createMany({ data: rows });
  }
  await db.lead.create({
    data: {
      id: ids.quoted,
      name: "Cotizado sintetico para reactivar",
      sourceId: ids.source,
      assignedToId: ids.seller,
      autoAssignmentEligible: false,
      createdAt: previousStart,
      commercialStartedAt: previousStart,
      commercialStage: "FOLLOW_UP",
      version: 2,
    },
  });
  await db.commercialMovement.create({
    data: {
      leadId: ids.quoted,
      from: "NEW",
      to: "FOLLOW_UP",
      effectiveAt: previousStart,
      sourceId: ids.source,
      responsibleId: ids.seller,
      actorId: ids.admin,
      leadVersion: 2,
    },
  });
  await db.lead.create({
    data: {
      id: ids.current,
      name: "Lead actual sintetico",
      sourceId: ids.source,
      assignedToId: ids.seller,
      autoAssignmentEligible: false,
    },
  });
  await db.lead.create({
    data: {
      id: ids.unknown,
      name: "Sin historial verificable sintetico",
      sourceId: ids.source,
      assignedToId: ids.seller,
      autoAssignmentEligible: false,
      createdAt: new Date("2020-01-01T12:00:00Z"),
    },
  });
  await db.leadNote.create({
    data: {
      leadId: ids.quoted,
      authorId: ids.seller,
      text: "Nota sintetica conservada",
    },
  });
  await db.commercialTask.create({
    data: {
      leadId: ids.quoted,
      ownerId: ids.seller,
      contact: "Sintetico",
      title: "Tarea sintetica conservada",
      priority: "MEDIUM",
      dueAt: new Date(),
      duration: 30,
    },
  });
  await db.commercialReport.create({
    data: {
      name: "Fotografia sintetica anterior",
      authorId: ids.admin,
      operationKey: "rehearsal-before",
      requestHash: "synthetic",
      snapshot: { calculationVersion: 3, marker: "unchanged" },
    },
  });
  console.log(JSON.stringify({ seeded: await db.lead.count(), previousMonth }));
}
async function verify() {
  assert.equal(process.version, "v24.22.1");
  const [version] = await db.$queryRaw`SHOW server_version`;
  assert.match(version.server_version, /^16\.15/);
  const admin = await login("admin"),
    seller = await login("seller"),
    other = await login("other");
  const catalog = (await call("/crm/catalogs", 200, seller)).body;
  if (mode === "off") {
    assert.equal(catalog.pipelinePeriodsEnabled, false);
    console.log("PASS: compatibility mode available");
    return;
  }
  assert.equal(catalog.pipelinePeriodsEnabled, true);
  const before = (await call("/crm/leads/" + ids.quoted, 200, seller)).body;
  assert.equal(before.managementClass, "HISTORICAL");
  assert.equal(before.commercialStage, "FOLLOW_UP");
  await call("/crm/leads/" + ids.quoted, 404, other);
  await call(
    "/crm/pipeline/" + ids.quoted + "/reactivate",
    404,
    other,
    { version: before.version },
    "PATCH",
  );
  const reactivated = (
    await call(
      "/crm/pipeline/" + ids.quoted + "/reactivate",
      200,
      seller,
      { version: before.version },
      "PATCH",
    )
  ).body;
  await call(
    "/crm/pipeline/" + ids.quoted,
    200,
    seller,
    { version: reactivated.version, stage: "PROPOSAL", month },
    "PATCH",
  );
  const previous = (
    await call(
      "/crm/pipeline?month=" + previousMonth + "&q=Cotizado",
      200,
      seller,
    )
  ).body;
  assert.equal(previous.readOnly, true);
  assert.equal(previous.items[0].commercialStage, "FOLLOW_UP");
  const current = (await call("/crm/leads/" + ids.current, 200, seller)).body;
  await call(
    "/crm/pipeline/" + ids.current,
    200,
    seller,
    { version: current.version, stage: "NOT_INTERESTED", month },
    "PATCH",
  );
  const discarded = (
    await call("/crm/pipeline?stage=NOT_INTERESTED", 200, seller)
  ).body;
  assert(discarded.items.some((l) => l.id === ids.current));
  const foreign = (
    await call("/crm/leads?portfolioClass=ALL&q=Cotizado", 200, other)
  ).body;
  assert.equal(foreign.total, 0);
  const source = await call(
    "/crm/leads?portfolioClass=HISTORICAL&pageSize=20&sourceId=" + ids.source,
    200,
    seller,
  );
  assert(source.body.total >= 1000);
  assert.equal(source.body.items.length, 20);
  const report = await db.commercialReport.findUniqueOrThrow({
    where: {
      authorId_operationKey: {
        authorId: ids.admin,
        operationKey: "rehearsal-before",
      },
    },
  });
  assert.deepEqual(report.snapshot, {
    calculationVersion: 3,
    marker: "unchanged",
  });
  assert.equal(await db.leadNote.count({ where: { leadId: ids.quoted } }), 1);
  assert.equal(
    await db.commercialTask.count({ where: { leadId: ids.quoted } }),
    1,
  );
  const response = await fetch(web + "/api/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: process.env.CORS_ORIGIN,
    },
    body: JSON.stringify({ email: "seller@rehearsal.example.test", password }),
  });
  assert.equal(response.status, 200);
  const cookies = response.headers.getSetCookie();
  assert(
    cookies.every(
      (c) =>
        /HttpOnly/i.test(c) && /SameSite=strict/i.test(c) && /Secure/i.test(c),
    ),
  );
  const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
  const bff = await fetch(web + "/api/crm/leads/" + ids.quoted, {
    headers: { Cookie: cookie },
  });
  assert.equal(bff.status, 200);
  assert.equal((await bff.json()).commercialStage, "PROPOSAL");
  console.log(
    JSON.stringify({
      verified: true,
      leads: await db.lead.count(),
      listElapsedMs: source.elapsedMs,
      node: process.version,
      postgres: version.server_version,
    }),
  );
}
(mode === "seed" ? seed() : verify())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
