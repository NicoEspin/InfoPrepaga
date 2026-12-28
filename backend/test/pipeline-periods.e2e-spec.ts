import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, CommercialStage } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from 'supertest';
import type { App } from 'supertest/types';
import * as bcrypt from 'bcrypt';
import { pipelineMonth } from '../src/crm/pipeline-periods';
import { R2Service } from '../src/crm/r2.service';

const database = process.env.CRM_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;
suite('Pipeline periods: populated upgrade, snapshots and ownership', () => {
  const schema = `pipeline_test_${randomUUID().replaceAll('-', '')}`;
  let db: PrismaClient, app: INestApplication<App>;
  let baseUrl: string, scopedUrl: string;
  let leadId: string, sourceId: string, sellerId: string, adminId: string;
  let seller: string, other: string, admin: string;
  const currentMonth = pipelineMonth();
  const previousStart = new Date(`${currentMonth}-01T12:00:00Z`);
  previousStart.setUTCMonth(previousStart.getUTCMonth() - 1);
  const previousMonth = previousStart.toISOString().slice(0, 7);
  const password = 'Synthetic-pipeline-password-2026';
  type Payload = {
    items: { id: string; commercialStage?: string }[];
    total: number;
    managementClass?: string;
  };
  const payload = (response: { body: unknown }) => response.body as Payload;
  const api = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const oldFlag = process.env.PIPELINE_PERIODS_ENABLED;

  function sql(text: string) {
    const file = join(tmpdir(), `pipeline-fixture-${randomUUID()}.sql`);
    writeFileSync(file, `SET search_path TO "${schema}";\n${text}`, 'utf8');
    try {
      execFileSync(
        process.env.PSQL_BIN ?? 'psql',
        [baseUrl, '-X', '-v', 'ON_ERROR_STOP=1', '-f', file],
        { stdio: 'pipe' },
      );
    } finally {
      unlinkSync(file);
    }
  }
  function initialize(...args: string[]) {
    return JSON.parse(
      execFileSync(
        process.execPath,
        ['scripts/pipeline-periods.cjs', ...args],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: scopedUrl },
          encoding: 'utf8',
        },
      ),
    ) as {
      dryRun: boolean;
      remainingMissing: number;
      finalized: boolean;
      nextCursor: string | null;
    };
  }
  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/starter_test'
    )
      throw new Error('Use only localhost/starter_test');
    url.searchParams.delete('schema');
    baseUrl = url.href;
    url.searchParams.set('schema', schema);
    scopedUrl = url.href;
    process.env.DATABASE_URL = scopedUrl;
    process.env.NODE_ENV = 'test';
    for (const key of [
      'YCLOUD_WABA_ID',
      'YCLOUD_BUSINESS_PHONE_NUMBER',
      'YCLOUD_WEBHOOK_SECRET',
      'YCLOUD_LEAD_SOURCE_CODE',
      'YCLOUD_TEST_SENDERS',
      'R2_ACCOUNT_ID',
      'R2_BUCKET_NAME',
    ])
      process.env[key] = '';
    process.env.YCLOUD_ENABLED = 'false';
    process.env.YCLOUD_ALLOW_NON_AD_TEST_MESSAGES = 'false';
    process.env.JWT_ACCESS_SECRET =
      'synthetic-pipeline-integration-secret-2026';
    db = new PrismaClient({ datasources: { db: { url: scopedUrl } } });
    await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const migrations = readdirSync('prisma/migrations')
      .filter((name) => /^\d/.test(name))
      .sort();
    const existing = migrations.filter((name) => name < '20261228000000');
    sql(
      existing
        .map((name) =>
          readFileSync(
            join('prisma/migrations', name, 'migration.sql'),
            'utf8',
          ),
        )
        .join('\n'),
    );
    for (const role of ['ADMIN', 'VENDEDOR'])
      await db.role.create({ data: { name: role } });
    const users = [];
    for (const [name, role] of [
      ['admin', 'ADMIN'],
      ['seller', 'VENDEDOR'],
      ['other', 'VENDEDOR'],
    ]) {
      const r = await db.role.findUniqueOrThrow({ where: { name: role } });
      users.push(
        await db.user.create({
          data: {
            email: `${name}@pipeline.example.test`,
            password: await bcrypt.hash(password, 4),
            roles: { create: { roleId: r.id } },
          },
        }),
      );
    }
    [adminId, sellerId] = users.map((user) => user.id);
    const source = await db.leadSource.create({
      data: { code: 'PIPELINE_TEST', name: 'Origen sintético' },
    });
    sourceId = source.id;
    const lead = await db.lead.create({
      data: {
        name: 'Cotizado histórico sintético',
        sourceId,
        assignedToId: sellerId,
        createdAt: previousStart,
        commercialStartedAt: previousStart,
        commercialStage: 'FOLLOW_UP',
        version: 2,
      },
    });
    leadId = lead.id;
    await db.commercialMovement.create({
      data: {
        leadId,
        from: 'NEW',
        to: 'FOLLOW_UP',
        effectiveAt: previousStart,
        sourceId,
        responsibleId: sellerId,
        actorId: adminId,
        leadVersion: 2,
      },
    });
    await db.leadNote.create({
      data: { leadId, authorId: sellerId, text: 'Nota a conservar' },
    });
    await db.commercialTask.create({
      data: {
        leadId,
        ownerId: sellerId,
        contact: 'Sintético',
        title: 'Tarea a conservar',
        priority: 'MEDIUM',
        dueAt: new Date(),
        duration: 30,
      },
    });
    const snapshot = { calculationVersion: 3, marker: 'unchanged' };
    await db.commercialReport.create({
      data: {
        name: 'Reporte previo',
        authorId: adminId,
        operationKey: randomUUID(),
        requestHash: 'synthetic',
        snapshot,
      },
    });
    const before = await db.lead.findUnique({
      where: { id: leadId },
      include: { notes: true, tasks: true, movements: true },
    });
    // Apply only the new migrations to the already-populated schema.
    for (const name of migrations.filter((name) => name >= '20261228000000'))
      sql(
        readFileSync(join('prisma/migrations', name, 'migration.sql'), 'utf8'),
      );
    expect(
      await db.lead.findUnique({
        where: { id: leadId },
        include: { notes: true, tasks: true, movements: true },
      }),
    ).toEqual(before);
    expect(initialize()).toMatchObject({ dryRun: true, remainingMissing: 1 });
    expect(await db.pipelineParticipation.count()).toBe(0);
    expect(initialize('--apply')).toMatchObject({ remainingMissing: 0 });
    initialize('--apply');
    expect(await db.pipelineParticipation.count()).toBe(1);
    expect(initialize('--apply', '--finalize')).toMatchObject({
      finalized: true,
    });
    expect((await db.commercialReport.findFirstOrThrow()).snapshot).toEqual(
      snapshot,
    );
    process.env.PIPELINE_PERIODS_ENABLED = 'true';
    const module = await Test.createTestingModule({
      imports: [(await import('../src/app.module.js')).AppModule],
    })
      .overrideProvider(R2Service)
      .useValue({})
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    const tokens = [];
    for (const user of users) {
      const result = await api()
        .post('/auth/login')
        .send({ email: user.email, password })
        .expect(200);
      tokens.push((result.body as { accessToken: string }).accessToken);
    }
    [admin, seller, other] = tokens;
  }, 90000);
  afterAll(async () => {
    await app?.close();
    if (db) {
      if (/^pipeline_test_[a-f0-9]+$/.test(schema))
        await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await db.$disconnect();
    }
    if (oldFlag === undefined) delete process.env.PIPELINE_PERIODS_ENABLED;
    else process.env.PIPELINE_PERIODS_ENABLED = oldFlag;
  });

  it('labels an older ACTIVE lead Histórico and applies the same filters to count and items', async () => {
    const all = await api()
      .get('/crm/leads?portfolioClass=ALL')
      .set(auth(seller))
      .expect(200);
    expect(payload(all).items).toEqual([
      expect.objectContaining({
        id: leadId,
        portfolioClass: 'ACTIVE',
        managementClass: 'HISTORICAL',
      }),
    ]);
    const active = await api()
      .get('/crm/leads?portfolioClass=ACTIVE')
      .set(auth(seller))
      .expect(200);
    expect(payload(active).total).toBe(0);
    const historical = await api()
      .get('/crm/leads?portfolioClass=HISTORICAL')
      .set(auth(seller))
      .expect(200);
    expect(payload(historical).total).toBe(1);
    const profile = await api()
      .get(`/crm/leads/${leadId}`)
      .set(auth(seller))
      .expect(200);
    expect(payload(profile).managementClass).toBe('HISTORICAL');
    await api()
      .patch(`/crm/pipeline/${leadId}`)
      .set(auth(seller))
      .send({ version: 2, stage: 'CONTACTED' })
      .expect(400);
  });
  it('prevents another seller from reading, searching, counting or reactivating the lead', async () => {
    await api().get(`/crm/leads/${leadId}`).set(auth(other)).expect(404);
    const results = await api()
      .get('/crm/leads?portfolioClass=ALL&q=Cotizado')
      .set(auth(other))
      .expect(200);
    expect(results.body).toMatchObject({ items: [], total: 0 });
    const pipeline = await api()
      .get(`/crm/pipeline?month=${previousMonth}`)
      .set(auth(other))
      .expect(200);
    expect(pipeline.body).toMatchObject({ items: [], total: 0 });
    await api()
      .patch(`/crm/pipeline/${leadId}/reactivate`)
      .set(auth(other))
      .send({ version: 2 })
      .expect(404);
    await api()
      .patch('/crm/leads/portfolio')
      .set(auth(seller))
      .send({
        targets: [{ id: leadId, version: 2 }],
        portfolioClass: 'ACTIVE',
        reason: 'No permitido',
      })
      .expect(403);
    expect(
      (await db.lead.findUniqueOrThrow({ where: { id: leadId } })).version,
    ).toBe(2);
  });
  it('reactivates in Cotizado exactly once under concurrent requests without changing original dates', async () => {
    const before = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
    const results = await Promise.all(
      [1, 2].map(() =>
        api()
          .patch(`/crm/pipeline/${leadId}/reactivate`)
          .set(auth(seller))
          .send({ version: 2 }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(after).toMatchObject({
      createdAt: before.createdAt,
      commercialStartedAt: before.commercialStartedAt,
      commercialStage: 'FOLLOW_UP',
      assignedToId: sellerId,
      autoAssignmentEligible: false,
      version: 3,
    });
    expect(await db.pipelineParticipation.count({ where: { leadId } })).toBe(2);
    expect(
      await db.leadActivity.count({
        where: { leadId, kind: 'pipeline-reactivated' },
      }),
    ).toBe(1);
    expect(await db.commercialMovement.count({ where: { leadId } })).toBe(1);
    await api()
      .patch(`/crm/pipeline/${leadId}/reactivate`)
      .set(auth(seller))
      .send({ version: 3 })
      .expect(200);
    const current = await api()
      .get('/crm/pipeline')
      .set(auth(seller))
      .expect(200);
    expect(payload(current).items).toEqual([
      expect.objectContaining({ id: leadId, commercialStage: 'FOLLOW_UP' }),
    ]);
  });
  it('keeps the previous close frozen after the current lead becomes Venta', async () => {
    await api()
      .patch(`/crm/pipeline/${leadId}`)
      .set(auth(seller))
      .send({ version: 3, stage: 'PROPOSAL', month: currentMonth })
      .expect(200);
    const previous = await api()
      .get(`/crm/pipeline?month=${previousMonth}&stage=FOLLOW_UP`)
      .set(auth(seller))
      .expect(200);
    expect(previous.body).toMatchObject({
      readOnly: true,
      total: 1,
      items: [
        expect.objectContaining({ id: leadId, commercialStage: 'FOLLOW_UP' }),
      ],
    });
    const current = await api()
      .get('/crm/pipeline?stage=PROPOSAL')
      .set(auth(seller))
      .expect(200);
    expect(payload(current).items[0].commercialStage).toBe('PROPOSAL');
    await api()
      .patch(`/crm/pipeline/${leadId}`)
      .set(auth(admin))
      .send({
        version: 4,
        stage: 'CONTACTED',
        month: previousMonth,
        reason: 'Intento anterior',
      })
      .expect(400);
    await api()
      .patch(`/crm/pipeline/${leadId}`)
      .set(auth(seller))
      .send({ version: 4, stage: 'CLOSED' })
      .expect(403);
    expect((await db.commercialReport.findFirstOrThrow()).snapshot).toEqual({
      calculationVersion: 3,
      marker: 'unchanged',
    });
  });
  it.each([
    'NEW',
    'CONTACTED',
    'FOLLOW_UP',
    'PROPOSAL',
    'CLOSED',
    'NOT_INTERESTED',
  ] as CommercialStage[])(
    'lets ADMIN reactivate %s without changing that stage',
    async (stage) => {
      const lead = await db.lead.create({
        data: {
          name: 'Etapa sintética',
          sourceId,
          assignedToId: sellerId,
          portfolioClass: 'HISTORICAL',
          commercialStage: stage,
          commercialStartedAt: previousStart,
          createdAt: previousStart,
        },
      });
      await api()
        .patch(`/crm/pipeline/${lead.id}/reactivate`)
        .set(auth(admin))
        .send({ version: 1 })
        .expect(200);
      expect(
        await db.pipelineParticipation.findUnique({
          where: { leadId_month: { leadId: lead.id, month: currentMonth } },
        }),
      ).toMatchObject({ stage });
    },
  );
  it('treats No interesa as a recoverable stage and rejects it while the switch is off', async () => {
    const lead = await db.lead.create({
      data: { name: 'Descartable sintético', sourceId, assignedToId: sellerId },
    });
    await api()
      .patch(`/crm/pipeline/${lead.id}`)
      .set(auth(seller))
      .send({ stage: 'NOT_INTERESTED', version: 1 })
      .expect(200);
    const profile = await api()
      .get(`/crm/leads/${lead.id}`)
      .set(auth(seller))
      .expect(200);
    expect(profile.body).toMatchObject({
      managementClass: 'ACTIVE',
      commercialStage: 'NOT_INTERESTED',
    });
    await api()
      .patch(`/crm/pipeline/${lead.id}`)
      .set(auth(seller))
      .send({ stage: 'FOLLOW_UP', version: 2 })
      .expect(200);
    process.env.PIPELINE_PERIODS_ENABLED = 'false';
    try {
      await api()
        .patch(`/crm/pipeline/${lead.id}`)
        .set(auth(seller))
        .send({ stage: 'NOT_INTERESTED', version: 3 })
        .expect(400);
    } finally {
      process.env.PIPELINE_PERIODS_ENABLED = 'true';
    }
  });
  it('preserves pending classification and requires an assigned active commercial user', async () => {
    const pending = await db.lead.create({
      data: {
        name: 'Pendiente',
        sourceId,
        assignedToId: sellerId,
        portfolioClass: 'UNCLASSIFIED',
      },
    });
    await api()
      .patch(`/crm/pipeline/${pending.id}/reactivate`)
      .set(auth(seller))
      .send({ version: 1 })
      .expect(400);
    const unassigned = await db.lead.create({
      data: { name: 'Sin responsable', sourceId, portfolioClass: 'HISTORICAL' },
    });
    await api()
      .patch(`/crm/pipeline/${unassigned.id}/reactivate`)
      .set(auth(admin))
      .send({ version: 1 })
      .expect(400);
  });
  it('preserves the existing ADMIN bulk activation for a lead already classified ACTIVE in an older month', async () => {
    const lead = await db.lead.create({
      data: {
        name: 'Bulk historical synthetic',
        sourceId,
        assignedToId: sellerId,
        createdAt: previousStart,
        commercialStartedAt: previousStart,
        commercialStage: 'FOLLOW_UP',
      },
    });
    await api()
      .patch('/crm/leads/portfolio')
      .set(auth(admin))
      .send({
        targets: [{ id: lead.id, version: 1 }],
        portfolioClass: 'ACTIVE',
        reason: 'Explicit reactivation',
      })
      .expect(200);
    expect(
      await db.pipelineParticipation.count({ where: { leadId: lead.id } }),
    ).toBe(2);
    const profile = await api()
      .get(`/crm/leads/${lead.id}`)
      .set(auth(seller))
      .expect(200);
    expect(payload(profile).managementClass).toBe('ACTIVE');
    const filtered = await api()
      .get(
        '/crm/leads?portfolioClass=HISTORICAL&sourceId=' + sourceId + '&q=Bulk',
      )
      .set(auth(seller))
      .expect(200);
    expect(payload(filtered).total).toBe(0);
  });
  it('excludes No interesa from allocation workload, just like No califica', async () => {
    await db.user.updateMany({ data: { receivesLeads: false } });
    const role = await db.role.findUniqueOrThrow({
      where: { name: 'VENDEDOR' },
    });
    const owners = [];
    for (const name of ['discarded', 'working'])
      owners.push(
        await db.user.create({
          data: {
            email: name + '@allocation.example.test',
            password: 'synthetic-only',
            receivesLeads: true,
            roles: { create: { roleId: role.id } },
          },
        }),
      );
    await db.lead.createMany({
      data: [
        {
          name: 'Not interested allocation',
          sourceId,
          assignedToId: owners[0].id,
          commercialStage: 'NOT_INTERESTED',
        },
        {
          name: 'Not qualified allocation',
          sourceId,
          assignedToId: owners[0].id,
          commercialStage: 'CLOSED',
        },
        {
          name: 'Working allocation',
          sourceId,
          assignedToId: owners[1].id,
          commercialStage: 'FOLLOW_UP',
        },
      ],
    });
    const response = await api()
      .post('/crm/leads')
      .set(auth(admin))
      .send({
        name: 'Allocation synthetic',
        email: 'allocation@example.test',
        sourceId,
      })
      .expect(201);
    expect(response.body as { assignedToId: string }).toMatchObject({
      assignedToId: owners[0].id,
    });
    await db.user.updateMany({
      where: { id: { in: owners.map((u) => u.id) } },
      data: { receivesLeads: false },
    });
  });
  it('does not invent a historical stage before commercial tracking began', async () => {
    const lead = await db.lead.create({
      data: {
        name: 'Sin historial anterior',
        sourceId,
        assignedToId: sellerId,
        createdAt: previousStart,
      },
    });
    expect(
      await db.pipelineParticipation.findUnique({
        where: { leadId_month: { leadId: lead.id, month: previousMonth } },
      }),
    ).toMatchObject({ stage: null });
    const result = await api()
      .get(`/crm/pipeline?month=${previousMonth}`)
      .set(auth(seller))
      .expect(200);
    expect(payload(result).items).toContainEqual(
      expect.objectContaining({
        id: lead.id,
        commercialStage: 'UNKNOWN',
        readOnly: true,
      }),
    );
  });
  it('uses Buenos Aires boundaries and handles bulk intake in indexed batches', async () => {
    const boundary = new Date(`${currentMonth}-01T02:59:59.999Z`);
    const lead = await db.lead.create({
      data: {
        name: 'Límite sintético',
        sourceId,
        createdAt: boundary,
        commercialStartedAt: previousStart,
        assignedToId: sellerId,
      },
    });
    expect(
      await db.pipelineParticipation.findUnique({
        where: { leadId_month: { leadId: lead.id, month: previousMonth } },
      }),
    ).not.toBeNull();
    await db.lead.createMany({
      data: Array.from({ length: 1000 }, (_, i) => ({
        name: `Volumen sintético ${i}`,
        sourceId,
        assignedToId: sellerId,
      })),
    });
    expect(
      await db.pipelineParticipation.count({ where: { month: currentMonth } }),
    ).toBeGreaterThanOrEqual(1000);
    const result = await api()
      .get('/crm/pipeline?pageSize=20')
      .set(auth(seller))
      .expect(200);
    expect(payload(result).items).toHaveLength(20);
    expect(payload(result).total).toBeGreaterThanOrEqual(1000);
  }, 30000);
  it('resumes bounded initialization batches and rolls back an unfinished finalization', async () => {
    const prefix = 'ffffffff-ffff-4fff-bfff-';
    const ids = Array.from(
      { length: 12 },
      (_, i) => prefix + String(i + 1).padStart(12, '0'),
    );
    await db.lead.createMany({
      data: ids.map((id) => ({
        id,
        name: 'Batch migration synthetic',
        sourceId,
        assignedToId: sellerId,
      })),
    });
    // Reproduce pre-migration rows lacking participation, only inside this synthetic schema.
    await db.pipelineParticipation.deleteMany({
      where: { leadId: { in: ids } },
    });
    const before = await db.lead.findMany({
      where: { id: { in: ids } },
      orderBy: { id: 'asc' },
    });
    const after = '--after=' + prefix + '000000000000';
    expect(initialize(after, '--limit=5')).toMatchObject({
      dryRun: true,
      remainingMissing: 12,
    });
    expect(() =>
      initialize(after, '--limit=5', '--apply', '--finalize'),
    ).toThrow();
    expect(
      await db.pipelineParticipation.count({ where: { leadId: { in: ids } } }),
    ).toBe(0);
    expect(initialize(after, '--limit=5', '--apply')).toMatchObject({
      remainingMissing: 7,
    });
    expect(
      initialize('--after=' + ids[4], '--limit=5', '--apply'),
    ).toMatchObject({ remainingMissing: 2 });
    expect(
      initialize('--after=' + ids[9], '--limit=5', '--apply'),
    ).toMatchObject({ remainingMissing: 0 });
    initialize(after, '--limit=5', '--apply');
    expect(
      await db.pipelineParticipation.count({ where: { leadId: { in: ids } } }),
    ).toBe(12);
    expect(
      await db.lead.findMany({
        where: { id: { in: ids } },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(before);
  }, 30000);
});
