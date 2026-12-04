import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import type { App } from 'supertest/types';
import { contactKeys } from '../src/crm/contact-keys';
import { CrmService } from '../src/crm/crm.service';
import type {
  DuplicatePageResponse,
  PendingDetailResponse,
  PendingPageResponse,
} from '../src/crm/duplicate-review.responses';

const database = process.env.CRM_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;
suite('Phone duplicates: real PostgreSQL, sessions and landing intake', () => {
  const schema = `duplicate_test_${randomUUID().replaceAll('-', '')}`;
  const landingToken = 'synthetic-duplicate-review-token-00001';
  let app: INestApplication<App>;
  let db: PrismaClient;
  let sourceId: string;
  let oldReceiptId: string;
  const identities: { id: string; token: string }[] = [];
  const api = () => request(app.getHttpServer());
  const auth = (index = 0) => ({
    Authorization: `Bearer ${identities[index].token}`,
  });
  const input = (phone: string) => ({
    submissionId: randomUUID(),
    formId: 'modal',
    name: 'Consulta sintética',
    phone,
    consent: true,
    privacyVersion: 'synthetic-v1',
    employment: 'DEPENDENCIA',
    age: 35,
    group: 'INDIVIDUAL',
    plan: 'SIN_DEFINIR',
  });
  const send = (body: ReturnType<typeof input>) =>
    api()
      .post('/integrations/v1/leads/infoprepaga')
      .set('Authorization', `Bearer ${landingToken}`)
      .send(body);
  async function lead(phone: string, owner: number | null = 1) {
    return db.lead.create({
      data: {
        name: 'Lead sintético',
        phone,
        ...contactKeys(null, phone),
        sourceId,
        assignedToId: owner === null ? null : identities[owner].id,
      },
    });
  }
  async function pending(phone: string) {
    const body = input(phone);
    await send(body).expect(201);
    return db.landingSubmission.findUniqueOrThrow({
      where: {
        landing_submissionId: {
          landing: 'infoprepaga',
          submissionId: body.submissionId,
        },
      },
    });
  }
  async function detail(id: string, actor = 0, page = 1, pageSize = 20) {
    const response = await api()
      .get(`/crm/duplicate-reviews/${id}?page=${page}&pageSize=${pageSize}`)
      .set(auth(actor))
      .expect(200);
    return response.body as PendingDetailResponse;
  }
  async function startApp() {
    const { AppModule } = await import('../src/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    await app.listen(0, '127.0.0.1');
  }

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/starter_test'
    )
      throw new Error('Use only localhost/starter_test for disposable tests');
    url.searchParams.set('schema', schema);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: 'test',
      YCLOUD_ENABLED: 'false',
      YCLOUD_WABA_ID: '',
      YCLOUD_BUSINESS_PHONE_NUMBER: '',
      JWT_ACCESS_SECRET: 'synthetic-duplicate-review-session-secret-0001',
      CRM_DATA_CONTROLLER_ID: 'synthetic-controller',
      LANDING_INFOPREPAGA_ENABLED: 'true',
      LANDING_INFOPREPAGA_CONTROLLER_ID: 'synthetic-controller',
      LANDING_INFOPREPAGA_TOKEN: landingToken,
      LANDING_INFOPREPAGA_PREVIOUS_TOKEN: '',
      LANDING_COBERTURAS_MEDICAS_TOKEN: '',
      LANDING_COBERTURAS_MEDICAS_PREVIOUS_TOKEN: '',
      LANDING_INFOPREPAGA_PRIVACY_VERSION: 'synthetic-v1',
    });
    const migrate = (file?: string) =>
      execFileSync(
        process.execPath,
        [
          require.resolve('prisma/build/index.js'),
          'migrate',
          'deploy',
          ...(file ? ['--schema', file] : []),
        ],
        { env: process.env, stdio: 'pipe' },
      );
    // Upgrade a database containing an old receipt, rather than testing only an empty schema.
    const previous = mkdtempSync(
      path.join(tmpdir(), 'crm-duplicate-migration-'),
    );
    cpSync('prisma/schema.prisma', path.join(previous, 'schema.prisma'));
    cpSync('prisma/migrations', path.join(previous, 'migrations'), {
      recursive: true,
      filter: (file) =>
        !file.includes('20261204120000_landing_duplicate_review'),
    });
    migrate(path.join(previous, 'schema.prisma'));
    db = new PrismaClient();
    sourceId = (
      await db.leadSource.findFirstOrThrow({ where: { code: 'LANDING_IP' } })
    ).id;
    const legacy = await db.lead.create({
      data: { name: 'Previo sintético', phone: '+5491123400000', sourceId },
    });
    oldReceiptId = randomUUID();
    await db.$executeRaw`INSERT INTO landing_submissions (id, landing, "submissionId", "requestHash", "controllerId", "formId", "privacyVersion", consent, payload, "leadId", "sourceId")
      VALUES (${oldReceiptId}, 'infoprepaga', ${randomUUID()}, 'synthetic', 'synthetic-controller', 'modal', 'synthetic-v1', true, '{}'::jsonb, ${legacy.id}, ${sourceId})`;
    migrate();
    migrate();
    for (const [index, role] of ['ADMIN', 'VENDEDOR', 'VENDEDOR'].entries()) {
      const accountRole = await db.role.upsert({
        where: { name: role },
        update: {},
        create: { name: role },
      });
      const account = await db.user.create({
        data: {
          email: `duplicate-${index}@example.test`,
          password: await bcrypt.hash('Synthetic-password-2026', 4),
          receivesLeads: false,
          roles: { create: { roleId: accountRole.id } },
        },
      });
      identities.push({ id: account.id, token: '' });
    }
    await startApp();
    for (const [index, identity] of identities.entries()) {
      const response = await api()
        .post('/auth/login')
        .send({
          email: `duplicate-${index}@example.test`,
          password: 'Synthetic-password-2026',
        })
        .expect(200);
      identity.token = (response.body as { accessToken: string }).accessToken;
    }
  }, 90_000);

  afterAll(async () => {
    if (app) await app.close();
    if (db) {
      if (!/^duplicate_test_[a-f0-9]{32}$/.test(schema))
        throw new Error('Unsafe schema cleanup');
      await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await db.$disconnect();
    }
  });

  it('preserves historical receipts and defaults them to LEGACY', async () => {
    const old = await db.landingSubmission.findUniqueOrThrow({
      where: { id: oldReceiptId },
    });
    expect(old.reviewStatus).toBe('LEGACY');
    expect(old.leadId).not.toBeNull();
  });

  it('normalizes phones, paginates every match and requires fresh manual confirmation', async () => {
    const phone = '+5491123456789';
    await lead(phone);
    await lead(phone);
    await lead(phone);
    const check = () =>
      api()
        .post('/crm/phone-duplicates')
        .set(auth())
        .send({ phone: '011 15 2345-6789', pageSize: 2 });
    const first = (await check().expect(201)).body as DuplicatePageResponse;
    expect(first.total).toBe(3);
    expect(first.items).toHaveLength(2);
    const values = { name: 'Alta sintética', phone, sourceId };
    await api().post('/crm/leads').set(auth()).send(values).expect(409);
    await lead(phone);
    await api()
      .post('/crm/leads')
      .set(auth())
      .send({ ...values, reviewToken: first.reviewToken })
      .expect(409);
    const fresh = (await check().expect(201)).body as DuplicatePageResponse;
    await api()
      .post('/crm/leads')
      .set(auth())
      .send({ ...values, reviewToken: fresh.reviewToken })
      .expect(201);
    await api()
      .post('/crm/phone-duplicates')
      .set(auth(1))
      .send({ phone })
      .expect(403);
    await api().post('/crm/leads').set(auth(1)).send(values).expect(403);
    await api().post('/crm/phone-duplicates').send({ phone }).expect(401);
  });

  it('keeps duplicate landings pending, idempotent and outside leads/assignment', async () => {
    const phone = '+5491123456701';
    await lead(phone);
    const before = await db.lead.count();
    const state = await db.assignmentState.findUniqueOrThrow({
      where: { id: 1 },
    });
    const body = input(phone);
    const responses = await Promise.all([send(body), send(body)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(
      responses.every((r) => JSON.stringify(r.body) === '{"ok":true}'),
    ).toBe(true);
    const receipt = await db.landingSubmission.findUniqueOrThrow({
      where: {
        landing_submissionId: {
          landing: 'infoprepaga',
          submissionId: body.submissionId,
        },
      },
    });
    expect(receipt.reviewStatus).toBe('PENDING');
    expect(receipt.leadId).toBeNull();
    expect(await db.lead.count()).toBe(before);
    expect(
      await db.assignmentState.findUniqueOrThrow({ where: { id: 1 } }),
    ).toEqual(state);
    await send({ ...body, name: 'Contenido cambiado' }).expect(409);
  });

  it('creates a normal lead when only the email matches', async () => {
    await db.lead.create({
      data: {
        name: 'Correo compartido',
        email: 'shared@example.test',
        ...contactKeys('shared@example.test'),
        sourceId,
      },
    });
    const body = { ...input('+5491123456702'), email: 'shared@example.test' };
    await send(body).expect(201);
    const row = await db.landingSubmission.findUniqueOrThrow({
      where: {
        landing_submissionId: {
          landing: 'infoprepaga',
          submissionId: body.submissionId,
        },
      },
    });
    expect(row.reviewStatus).toBe('AUTO_CREATED');
    expect(row.leadId).not.toBeNull();
  });

  it('only exposes fully owned pending sets, including their counts and every page', async () => {
    const ownPhone = '+5491123456703';
    await lead(ownPhone);
    await lead(ownPhone);
    const own = await pending(ownPhone);
    const mixedPhone = '+5491123456704';
    await lead(mixedPhone);
    await lead(mixedPhone, 2);
    const mixed = await pending(mixedPhone);
    const freePhone = '+5491123456705';
    await lead(freePhone);
    await lead(freePhone, null);
    const unassigned = await pending(freePhone);
    for (const id of [mixed.id, unassigned.id]) {
      await api().get(`/crm/duplicate-reviews/${id}`).set(auth(1)).expect(404);
      await api()
        .post(`/crm/duplicate-reviews/${id}/resolve`)
        .set(auth(1))
        .send({ action: 'DISCARD', version: 1, reviewToken: 'a'.repeat(64) })
        .expect(404);
    }
    await api()
      .get(`/crm/duplicate-reviews/${own.id}`)
      .set(auth(2))
      .expect(404);
    const list = (
      await api()
        .get('/crm/duplicate-reviews?pageSize=100')
        .set(auth(1))
        .expect(200)
    ).body as PendingPageResponse;
    expect(list.items.map((row) => row.id)).toContain(own.id);
    expect(list.items.map((row) => row.id)).not.toContain(mixed.id);
    expect(list.items.map((row) => row.id)).not.toContain(unassigned.id);
    expect(list.total).toBe(list.items.length);
    const page = await detail(own.id, 1, 2, 1);
    expect(page.matches.total).toBe(2);
    expect(page.matches.items).toHaveLength(1);
    expect(page.matches.items[0].assignedToId).toBe(identities[1].id);
    expect((await detail(mixed.id)).matches.total).toBe(2);
  });

  it('merges only the inquiry, preserves the lead and rejects a second concurrent decision', async () => {
    const phone = '+5491123456706';
    const original = await lead(phone);
    await db.leadNote.create({
      data: {
        leadId: original.id,
        authorId: identities[1].id,
        text: 'Nota conservada',
      },
    });
    const task = await db.commercialTask.create({
      data: {
        leadId: original.id,
        ownerId: identities[1].id,
        contact: 'Contacto',
        title: 'Tarea conservada',
        dueAt: new Date(),
        duration: 30,
        priority: 'MEDIUM',
      },
    });
    const receipt = await pending(phone);
    const data = await detail(receipt.id, 1);
    const resolve = () =>
      api()
        .post(`/crm/duplicate-reviews/${receipt.id}/resolve`)
        .set(auth(1))
        .send({
          action: 'MERGE',
          leadId: original.id,
          version: 1,
          reviewToken: data.matches.reviewToken,
        });
    const responses = await Promise.all([resolve(), resolve()]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 404]);
    expect(
      await db.lead.findUniqueOrThrow({ where: { id: original.id } }),
    ).toEqual(original);
    expect(await db.leadNote.count({ where: { leadId: original.id } })).toBe(1);
    expect(
      await db.commercialTask.findUnique({ where: { id: task.id } }),
    ).toEqual(task);
    expect(
      await db.leadActivity.count({
        where: { leadId: original.id, kind: 'landing-inquiry' },
      }),
    ).toBe(1);
    const resolved = await db.landingSubmission.findUniqueOrThrow({
      where: { id: receipt.id },
    });
    expect(resolved.reviewStatus).toBe('MERGED');
    expect(resolved.resolvedById).toBe(identities[1].id);
  });

  it('creates with the reviewing seller and discards without creating a lead', async () => {
    const phone = '+5491123456707';
    await lead(phone);
    const first = await pending(phone);
    const data = await detail(first.id, 1);
    const response = await api()
      .post(`/crm/duplicate-reviews/${first.id}/resolve`)
      .set(auth(1))
      .send({
        action: 'CREATE',
        version: 1,
        reviewToken: data.matches.reviewToken,
      })
      .expect(201);
    const created = await db.lead.findUniqueOrThrow({
      where: { id: (response.body as { leadId: string }).leadId },
    });
    expect(created.assignedToId).toBe(identities[1].id);
    expect(
      await db.leadActivity.count({
        where: { leadId: created.id, kind: 'imported' },
      }),
    ).toBe(0);
    const second = await pending(phone);
    const next = await detail(second.id, 1);
    const before = await db.lead.count();
    await api()
      .post(`/crm/duplicate-reviews/${second.id}/resolve`)
      .set(auth(1))
      .send({
        action: 'DISCARD',
        version: 1,
        reviewToken: next.matches.reviewToken,
      })
      .expect(201);
    expect(await db.lead.count()).toBe(before);
    const discarded = await db.landingSubmission.findUniqueOrThrow({
      where: { id: second.id },
    });
    expect(discarded.reviewStatus).toBe('DISCARDED');
    expect(discarded.leadId).toBeNull();
    expect(discarded.resolvedAt).not.toBeNull();
    expect(discarded.resolvedById).toBe(identities[1].id);
  });

  it('revalidates reassignment and changed matches before every resolution', async () => {
    const phone = '+5491123456708';
    const original = await lead(phone);
    const receipt = await pending(phone);
    const old = await detail(receipt.id, 1);
    await db.lead.update({
      where: { id: original.id },
      data: { assignedToId: identities[2].id, version: { increment: 1 } },
    });
    await api()
      .post(`/crm/duplicate-reviews/${receipt.id}/resolve`)
      .set(auth(1))
      .send({
        action: 'CREATE',
        version: 1,
        reviewToken: old.matches.reviewToken,
      })
      .expect(404);
    await api()
      .post(`/crm/duplicate-reviews/${receipt.id}/resolve`)
      .set(auth())
      .send({
        action: 'CREATE',
        version: 1,
        reviewToken: old.matches.reviewToken,
      })
      .expect(409);
    const fresh = await detail(receipt.id);
    await api()
      .post(`/crm/duplicate-reviews/${receipt.id}/resolve`)
      .set(auth())
      .send({
        action: 'MERGE',
        leadId: randomUUID(),
        version: 1,
        reviewToken: fresh.matches.reviewToken,
      })
      .expect(400);
  });

  it('retains pending inquiries across an application restart', async () => {
    const phone = '+5491123456709';
    await lead(phone);
    const receipt = await pending(phone);
    await app.close();
    await startApp();
    expect((await detail(receipt.id, 1)).inquiry.id).toBe(receipt.id);
    expect(
      (
        await db.landingSubmission.findUniqueOrThrow({
          where: { id: receipt.id },
        })
      ).reviewStatus,
    ).toBe('PENDING');
  });

  it('uses normal rotation when ADMIN approves creation', async () => {
    await db.user.update({
      where: { id: identities[2].id },
      data: { receivesLeads: true },
    });
    await app.get(CrmService).distributePending();
    const phone = '+5491123456710';
    await lead(phone);
    const receipt = await pending(phone);
    const data = await detail(receipt.id);
    const response = await api()
      .post(`/crm/duplicate-reviews/${receipt.id}/resolve`)
      .set(auth())
      .send({
        action: 'CREATE',
        version: 1,
        reviewToken: data.matches.reviewToken,
      })
      .expect(201);
    expect(
      (
        await db.lead.findUniqueOrThrow({
          where: { id: (response.body as { leadId: string }).leadId },
        })
      ).assignedToId,
    ).toBe(identities[2].id);
    await db.user.update({
      where: { id: identities[2].id },
      data: { receivesLeads: false },
    });
  });

  it('serializes distinct simultaneous inquiries sharing a previously unknown phone', async () => {
    const phone = '+5491123456712';
    const results = await Promise.all([send(input(phone)), send(input(phone))]);
    expect(results.every((result) => result.status === 201)).toBe(true);
    expect(await db.lead.count({ where: { phoneKey: phone } })).toBe(1);
    expect(
      await db.landingSubmission.count({
        where: { phoneKey: phone, reviewStatus: 'PENDING' },
      }),
    ).toBe(1);
    expect(
      await db.landingSubmission.count({
        where: { phoneKey: phone, reviewStatus: 'AUTO_CREATED' },
      }),
    ).toBe(1);
  });

  it('includes legacy unkeyed phone records and handles zero matches without requiring confirmation', async () => {
    const phone = '+5491123456711';
    const old = await lead(phone);
    await db.lead.update({
      where: { id: old.id },
      data: { phoneKey: null, contactKeysVersion: 0 },
    });
    const result = await api()
      .post('/crm/phone-duplicates')
      .set(auth())
      .send({ phone })
      .expect(201);
    expect((result.body as DuplicatePageResponse).total).toBe(1);
    expect(
      (await db.lead.findUniqueOrThrow({ where: { id: old.id } }))
        .contactKeysVersion,
    ).toBe(1);
    const empty = await api()
      .post('/crm/phone-duplicates')
      .set(auth())
      .send({ phone: '' })
      .expect(201);
    expect((empty.body as DuplicatePageResponse).total).toBe(0);
    await api()
      .post('/crm/leads')
      .set(auth())
      .send({ name: 'Sólo correo', email: 'only-email@example.test', sourceId })
      .expect(201);
  });
});
