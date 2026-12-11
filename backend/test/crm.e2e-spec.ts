import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { AccountsService } from '../src/users/accounts.service';
import { CrmService } from '../src/crm/crm.service';
import { R2Service } from '../src/crm/r2.service';
import { PrismaService } from '../src/prisma/prisma.service';
import type { App } from 'supertest/types';
import type { Lead, CommercialTask } from '@prisma/client';

// Opt in explicitly. Each run gets a new schema; no existing data is deleted.
const database = process.env.CRM_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;
suite('Commercial API with real PostgreSQL and sessions', () => {
  let app: INestApplication<App>;
  let db: PrismaClient;
  let admin: string;
  let sellerA: string;
  let sellerB: string;
  let adminId: string;
  let sellerAId: string;
  let sellerBId: string;
  let sourceId: string;
  let crm: CrmService;
  const password = 'Synthetic-only-password-2026';
  const schema = `crm_test_${randomUUID().replaceAll('-', '')}`;
  const api = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const taskValues = {
    contact: 'Contacto sintético',
    title: 'Seguimiento sintético',
    dueAt: '2026-11-03T02:30:00Z',
    duration: 60,
    priority: 'MEDIUM',
  };

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/starter_test'
    )
      throw new Error('Use only localhost/starter_test for CRM tests');
    url.searchParams.set('schema', schema);
    process.env.DATABASE_URL = url.href;
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET =
      'synthetic-crm-integration-test-secret-2026';
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      { cwd: process.cwd(), env: process.env, stdio: 'pipe' },
    );
    db = new PrismaClient();
    const adminRole = await db.role.create({ data: { name: 'ADMIN' } });
    await db.permission.create({
      data: {
        action: 'manage',
        resource: 'users',
        roles: { create: { roleId: adminRole.id } },
      },
    });
    await db.role.create({ data: { name: 'VENDEDOR' } });
    const account = await db.user.create({
      data: {
        email: 'admin@example.com',
        password: await bcrypt.hash(password, 4),
        roles: { create: { roleId: adminRole.id } },
      },
    });
    adminId = account.id;
    const { AppModule } = await import('../src/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    await app.listen(0, '127.0.0.1');
    crm = app.get(CrmService);
    const login = await api()
      .post('/auth/login')
      .send({ email: 'admin@example.com', password })
      .expect(200);
    admin = (login.body as { accessToken: string }).accessToken;
    for (const name of ['a', 'b']) {
      const response = await api()
        .post('/auth/register')
        .set(auth(admin))
        .send({
          email: `${name}@example.com`,
          password,
          firstName: `Vendedor ${name}`,
        })
        .expect(201);
      if (name === 'a') {
        sellerA = (response.body as { accessToken: string }).accessToken;
        sellerAId = (response.body as { user: { id: string } }).user.id;
      } else {
        sellerB = (response.body as { accessToken: string }).accessToken;
        sellerBId = (response.body as { user: { id: string } }).user.id;
      }
    }
    sourceId = (await db.leadSource.findFirstOrThrow()).id;
    const settings = await api()
      .get('/crm/assignment-settings')
      .set(auth(admin))
      .expect(200);
    expect(settings.body).toEqual({ ignoreWorkload: false });
    // These legacy scenarios specifically verify rotation, not load balancing.
    await api()
      .patch('/crm/assignment-settings')
      .set(auth(admin))
      .send({ ignoreWorkload: true })
      .expect(200);
  }, 90_000);

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.$disconnect();
  });

  it('hard-deletes a lead and every linked record, with admin-only access and version checks', async () => {
    const lead = await db.lead.create({
      data: {
        name: 'Lead sintético para eliminar',
        sourceId,
        assignedToId: sellerAId,
        commercialStage: 'FOLLOW_UP',
      },
    });
    const untouched = await db.lead.create({
      data: {
        name: 'Lead sintético conservado',
        sourceId,
        assignedToId: sellerBId,
      },
    });
    const task = await db.commercialTask.create({
      data: {
        ...taskValues,
        priority: 'MEDIUM',
        leadId: lead.id,
        ownerId: sellerAId,
      },
    });
    await db.taskNote.create({
      data: { taskId: task.id, authorId: sellerAId, text: 'Nota sintética' },
    });
    await db.leadNote.create({
      data: { leadId: lead.id, authorId: sellerAId, text: 'Nota sintética' },
    });
    await db.leadActivity.create({
      data: {
        leadId: lead.id,
        actorId: adminId,
        kind: 'registered',
        detail: {},
      },
    });
    await db.commercialMovement.create({
      data: {
        leadId: lead.id,
        from: 'NEW',
        to: 'FOLLOW_UP',
        sourceId,
        actorId: adminId,
        leadVersion: 1,
      },
    });
    const batch = await db.leadImportBatch.create({
      data: {
        ownerId: adminId,
        fileName: 'sintetico.xlsx',
        sheets: ['Hoja1'],
        warnings: [],
        expiresAt: new Date(Date.now() + 60000),
        total: 1,
      },
    });
    await db.leadImportRow.create({
      data: {
        batchId: batch.id,
        sheet: 'Hoja1',
        rowNumber: 1,
        group: 'synthetic',
        name: 'Sintético',
        nameCandidates: [],
        nameResolved: true,
        formulaFields: [],
        email: '',
        phone: '',
        observations: '',
        metadata: {},
        advisor: '',
        reviewedMatches: [],
        leadId: lead.id,
      },
    });
    await db.leadImportAppearance.create({
      data: {
        fingerprint: randomUUID(),
        leadId: lead.id,
        batchId: batch.id,
        fileName: 'sintetico.xlsx',
        sheet: 'Hoja1',
        rowNumber: 1,
        sourceId,
        original: {},
      },
    });
    await db.landingSubmission.create({
      data: {
        landing: 'synthetic',
        submissionId: randomUUID(),
        requestHash: 'synthetic',
        controllerId: 'synthetic',
        formId: 'test',
        privacyVersion: 'test',
        consent: true,
        payload: {},
        leadId: lead.id,
        sourceId,
      },
    });
    const event = await db.yCloudInboundEvent.create({
      data: {
        id: randomUUID(),
        eventType: 'synthetic',
        apiVersion: 'v2',
        emittedAt: new Date(),
        leadId: lead.id,
        status: 'PROCESSED',
      },
    });
    await db.yCloudInboundRetry.create({
      data: {
        eventId: event.id,
        actorId: adminId,
        previousStatus: 'REVIEW',
        previousAttempts: 1,
      },
    });
    await db.leadAttachment.create({
      data: {
        leadId: lead.id,
        objectKey: `leads/${lead.id}/synthetic`,
        name: 'sintetico.pdf',
        contentType: 'application/pdf',
        size: 16,
      },
    });
    const storage = jest
      .spyOn(app.get(R2Service), 'remove')
      .mockResolvedValue();
    try {
      for (const token of [sellerA, sellerB]) {
        await api()
          .delete(`/crm/leads/${lead.id}`)
          .set(auth(token))
          .send({ version: 1 })
          .expect(403);
      }
      await api()
        .delete(`/crm/leads/${lead.id}`)
        .send({ version: 1 })
        .expect(401);
      await api()
        .delete(`/crm/leads/${lead.id}`)
        .set(auth(admin))
        .send({})
        .expect(400);
      await api()
        .delete(`/crm/leads/${lead.id}`)
        .set(auth(admin))
        .send({ version: 2 })
        .expect(409);
      expect(storage).not.toHaveBeenCalled();
      await api()
        .delete(`/crm/leads/${lead.id}`)
        .set(auth(admin))
        .send({ version: 1 })
        .expect(200, { deleted: true });
      expect(storage).toHaveBeenCalledWith(`leads/${lead.id}/synthetic`);
      const where = { leadId: lead.id };
      expect(await db.lead.findUnique({ where: { id: lead.id } })).toBeNull();
      for (const count of await Promise.all([
        db.commercialTask.count({ where }),
        db.taskNote.count({ where: { taskId: task.id } }),
        db.leadNote.count({ where }),
        db.leadActivity.count({ where }),
        db.commercialMovement.count({ where }),
        db.leadImportAppearance.count({ where }),
        db.leadImportRow.count({ where }),
        db.landingSubmission.count({ where }),
        db.yCloudInboundRetry.count({ where: { eventId: event.id } }),
        db.yCloudInboundEvent.count({ where }),
        db.leadAttachment.count({ where }),
      ]))
        expect(count).toBe(0);
      expect(await db.lead.count({ where: { id: untouched.id } })).toBe(1);
      expect(await db.leadImportBatch.count({ where: { id: batch.id } })).toBe(
        1,
      );
      await api().get(`/crm/leads/${lead.id}`).set(auth(admin)).expect(404);
      await api()
        .delete(`/crm/leads/${lead.id}`)
        .set(auth(admin))
        .send({ version: 1 })
        .expect(404);
      const list = await api()
        .get('/crm/leads?q=Lead sintético para eliminar')
        .set(auth(admin))
        .expect(200);
      expect((list.body as { total: number }).total).toBe(0);
      const pipeline = await api()
        .get('/crm/pipeline')
        .set(auth(admin))
        .expect(200);
      expect(JSON.stringify(pipeline.body)).not.toContain(lead.id);
    } finally {
      storage.mockRestore();
      await db.lead.delete({ where: { id: untouched.id } });
    }
  });

  it('keeps unassigned leads private and resumes FIFO distribution atomically', async () => {
    const first = (
      await api()
        .post('/crm/leads')
        .set(auth(admin))
        .send({ name: 'Primero', phone: 'Sintético 1', sourceId })
        .expect(201)
    ).body as Lead;
    const second = (
      await api()
        .post('/crm/leads')
        .set(auth(admin))
        .send({ name: 'Segundo', phone: 'Sintético 2', sourceId })
        .expect(201)
    ).body as Lead;
    expect(first.assignedToId).toBeNull();
    expect(
      (
        await api()
          .get('/crm/leads?unassigned=true')
          .set(auth(sellerA))
          .expect(200)
      ).body,
    ).toMatchObject({ total: 0 });
    await api().get(`/crm/leads/${first.id}`).set(auth(sellerA)).expect(404);
    await api()
      .patch(`/crm/users/${sellerAId}`)
      .set(auth(admin))
      .send({ receivesLeads: true })
      .expect(200);
    const pending = await db.lead.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(pending.map((lead) => lead.assignedToId)).toEqual([
      sellerAId,
      sellerAId,
    ]);
    const events = await db.leadActivity.findMany({
      where: { kind: 'assigned' },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((event) => event.leadId)).toEqual([first.id, second.id]);
    await api()
      .patch(`/crm/users/${sellerBId}`)
      .set(auth(admin))
      .send({ receivesLeads: true })
      .expect(200);
    const created = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        api()
          .post('/crm/leads')
          .set(auth(admin))
          .send({
            name: `Concurrente ${index}`,
            phone: `Sintético ${index}`,
            sourceId,
          })
          .expect(201),
      ),
    );
    expect(
      created.filter(
        (response) => (response.body as Lead).assignedToId === sellerAId,
      ),
    ).toHaveLength(6);
    expect(
      created.filter(
        (response) => (response.body as Lead).assignedToId === sellerBId,
      ),
    ).toHaveLength(6);
    const assignments = await db.leadActivity.count({
      where: {
        leadId: {
          in: created.map((response) => (response.body as Lead).id),
        },
        kind: 'assigned',
      },
    });
    expect(assignments).toBe(12);
  });

  it.each([false, true])(
    'keeps task/lead notes separate and scoped after reassignment (completed=%s)',
    async (completed) => {
      const lead = await db.lead.create({
        data: {
          name: 'Notas y detalle sintéticos',
          email: `${randomUUID()}@example.test`,
          sourceId,
          assignedToId: sellerAId,
        },
      });
      const response = await api()
        .post('/crm/tasks')
        .set(auth(sellerA))
        .send({ ...taskValues, leadId: lead.id })
        .expect(201);
      const task = response.body as CommercialTask;
      await api().get(`/crm/tasks/${task.id}`).expect(401);
      await api().get(`/crm/tasks/${task.id}`).set(auth(sellerB)).expect(404);
      await api()
        .get(`/crm/tasks/${task.id}/notes`)
        .set(auth(sellerB))
        .expect(404);
      await api()
        .post(`/crm/tasks/${task.id}/notes`)
        .set(auth(sellerB))
        .send({ text: 'Ajena' })
        .expect(404);
      for (const text of ['', ' ', 'a'.repeat(501)]) {
        await api()
          .post(`/crm/tasks/${task.id}/notes`)
          .set(auth(sellerA))
          .send({ text })
          .expect(400);
      }
      await api()
        .post(`/crm/tasks/${task.id}/notes`)
        .set(auth(sellerA))
        .send({ text: 'Autor falsificado', authorId: sellerBId })
        .expect(400);
      const note = await api()
        .post(`/crm/tasks/${task.id}/notes`)
        .set(auth(sellerA))
        .send({ text: '  Solo en esta tarea  ' })
        .expect(201);
      expect(note.body).toMatchObject({
        taskId: task.id,
        authorId: sellerAId,
        text: 'Solo en esta tarea',
      });
      await db.taskNote.createMany({
        data: [
          {
            taskId: task.id,
            authorId: sellerAId,
            text: 'Anterior',
            createdAt: new Date('2026-01-01T12:00:00Z'),
          },
          {
            taskId: task.id,
            authorId: sellerAId,
            text: 'Intermedia',
            createdAt: new Date('2026-02-01T12:00:00Z'),
          },
        ],
      });
      const first = await api()
        .get(`/crm/tasks/${task.id}/notes?pageSize=1`)
        .set(auth(sellerA))
        .expect(200);
      expect(first.body).toMatchObject({
        total: 3,
        items: [{ text: 'Solo en esta tarea', author: { id: sellerAId } }],
      });
      const second = await api()
        .get(`/crm/tasks/${task.id}/notes?pageSize=1&page=2`)
        .set(auth(admin))
        .expect(200);
      expect(second.body).toMatchObject({
        total: 3,
        items: [{ text: 'Intermedia' }],
      });
      expect(await db.leadNote.count({ where: { leadId: lead.id } })).toBe(0);
      await api()
        .post(`/crm/leads/${lead.id}/notes`)
        .set(auth(sellerA))
        .send({ text: 'Solo en el lead' })
        .expect(201);
      expect(await db.taskNote.count({ where: { taskId: task.id } })).toBe(3);
      const leadNotes = await api()
        .get(`/crm/leads/${lead.id}/notes`)
        .set(auth(sellerA))
        .expect(200);
      expect(leadNotes.body).toMatchObject({
        total: 1,
        items: [{ text: 'Solo en el lead' }],
      });
      if (completed)
        await api()
          .patch(`/crm/tasks/${task.id}`)
          .set(auth(sellerA))
          .send({ version: task.version, completed: true })
          .expect(200);
      const currentLead = await db.lead.findUniqueOrThrow({
        where: { id: lead.id },
      });
      await api()
        .patch(`/crm/leads/${lead.id}/assignment`)
        .set(auth(admin))
        .send({ version: currentLead.version, assignedToId: sellerBId })
        .expect(200);
      for (const suffix of ['', '/notes']) {
        await api()
          .get(`/crm/tasks/${task.id}${suffix}`)
          .set(auth(sellerA))
          .expect(404);
        await api()
          .get(`/crm/tasks/${task.id}${suffix}`)
          .set(auth(sellerB))
          .expect(200);
      }
      await api()
        .post(`/crm/tasks/${task.id}/notes`)
        .set(auth(sellerA))
        .send({ text: 'Ya no autorizada' })
        .expect(404);
      const detail = await api()
        .get(`/crm/tasks/${task.id}`)
        .set(auth(sellerB))
        .expect(200);
      await api()
        .patch(`/crm/tasks/${task.id}`)
        .set(auth(sellerB))
        .send({
          version: (detail.body as CommercialTask).version,
          completed: !completed,
        })
        .expect(200);
      const changed = await db.commercialTask.findUniqueOrThrow({
        where: { id: task.id },
      });
      expect(Boolean(changed.completedAt)).toBe(!completed);
      expect(await db.taskNote.count({ where: { taskId: task.id } })).toBe(3);
    },
  );

  it('supports notes on standalone tasks without granting another vendor access', async () => {
    const response = await api()
      .post('/crm/tasks')
      .set(auth(sellerA))
      .send({ ...taskValues, contact: 'Contacto sin lead sintético' })
      .expect(201);
    const task = response.body as CommercialTask;
    expect(task.leadId).toBeNull();
    await api()
      .post(`/crm/tasks/${task.id}/notes`)
      .set(auth(sellerA))
      .send({ text: 'Nota sin lead' })
      .expect(201);
    await api().get(`/crm/tasks/${task.id}`).set(auth(sellerB)).expect(404);
    await api()
      .get(`/crm/tasks/${task.id}/notes`)
      .set(auth(sellerB))
      .expect(404);
    const notes = await api()
      .get(`/crm/tasks/${task.id}/notes`)
      .set(auth(admin))
      .expect(200);
    expect(notes.body).toMatchObject({
      total: 1,
      items: [{ text: 'Nota sin lead' }],
    });
  });

  it('enforces scope for search, detail, history, notes, editing and task counts', async () => {
    const other = await db.lead.findFirstOrThrow({
      where: { assignedToId: sellerBId },
    });
    // Search is partial: Concurrente 1 also matches Concurrente 10. Use a unique fixture marker.
    other.name = `Aislamiento ${randomUUID()}`;
    await db.lead.update({
      where: { id: other.id },
      data: { name: other.name },
    });
    const own = await db.lead.findFirstOrThrow({
      where: { assignedToId: sellerAId },
    });
    const created = await api()
      .post('/crm/tasks')
      .set(auth(sellerB))
      .send({ ...taskValues, leadId: other.id })
      .expect(201);
    const task = created.body as CommercialTask;
    const list = await api()
      .get(`/crm/leads?assignedToId=${sellerBId}`)
      .set(auth(sellerA))
      .expect(200);
    expect(list.body).toMatchObject({ items: [], total: 0 });
    expect(
      (
        await api()
          .get(`/crm/leads?q=${encodeURIComponent(other.name)}`)
          .set(auth(sellerA))
          .expect(200)
      ).body,
    ).toMatchObject({ total: 0 });
    await api().get(`/crm/leads/${other.id}`).set(auth(sellerA)).expect(404);
    await api()
      .get(`/crm/leads/${other.id}/history`)
      .set(auth(sellerA))
      .expect(404);
    await api()
      .post(`/crm/leads/${other.id}/notes`)
      .set(auth(sellerA))
      .send({ text: 'Intento ajeno' })
      .expect(404);
    await api()
      .patch(`/crm/leads/${other.id}`)
      .set(auth(sellerA))
      .send({ name: 'No permitido', version: other.version })
      .expect(404);
    await api()
      .patch(`/crm/leads/${other.id}/status`)
      .set(auth(sellerA))
      .send({ status: 'PROSPECT', version: other.version })
      .expect(404);
    await api()
      .patch(`/crm/leads/${own.id}/assignment`)
      .set(auth(sellerA))
      .send({ assignedToId: sellerBId, version: own.version })
      .expect(403);
    await api()
      .patch(`/crm/leads/${own.id}`)
      .set(auth(sellerA))
      .send({ assignedToId: sellerBId, version: own.version })
      .expect(400);
    await api()
      .post('/crm/leads')
      .set(auth(sellerA))
      .send({ name: 'No permitido', phone: 'Sintético', sourceId })
      .expect(403);
    await api()
      .post('/crm/tasks')
      .set(auth(sellerA))
      .send({ ...taskValues, leadId: other.id })
      .expect(404);
    await api()
      .patch(`/crm/tasks/${task.id}`)
      .set(auth(sellerA))
      .send({ version: task.version, completed: true })
      .expect(404);
    const hidden = await api()
      .get(`/crm/tasks?leadId=${other.id}`)
      .set(auth(sellerA))
      .expect(200);
    expect(hidden.body).toMatchObject({
      items: [],
      total: 0,
      counts: { pending: 0, completed: 0 },
    });
    await api().get('/crm/users').set(auth(sellerA)).expect(403);
    await api()
      .post('/crm/sources')
      .set(auth(sellerA))
      .send({ name: 'Prohibido' })
      .expect(403);
    await api().get('/crm/leads').expect(401);
    await api()
      .post(`/crm/leads/${own.id}/notes`)
      .set(auth(sellerA))
      .send({ text: 'Nota autorizada' })
      .expect(201);
    const history = await api()
      .get(`/crm/leads/${own.id}/history?pageSize=1`)
      .set(auth(sellerA))
      .expect(200);
    expect((history.body as { items: unknown[] }).items).toHaveLength(1);
    expect((history.body as { total: number }).total).toBeGreaterThan(1);
    await api()
      .patch(`/crm/leads/${own.id}`)
      .set(auth(sellerA))
      .send({ name: 'Obsoleto', version: own.version })
      .expect(409);
  });

  it('transfers pending tasks, preserves authorship and rejects stale concurrent writes', async () => {
    const lead = await db.lead.findFirstOrThrow({
      where: { assignedToId: sellerAId },
    });
    const task = (
      await api()
        .post('/crm/tasks')
        .set(auth(sellerA))
        .send({ ...taskValues, leadId: lead.id })
        .expect(201)
    ).body as CommercialTask;
    const complete = (
      await api()
        .post('/crm/tasks')
        .set(auth(sellerA))
        .send({ ...taskValues, leadId: lead.id })
        .expect(201)
    ).body as CommercialTask;
    await api()
      .patch(`/crm/tasks/${complete.id}`)
      .set(auth(sellerA))
      .send({ version: complete.version, completed: true })
      .expect(200);
    await api()
      .post(`/crm/leads/${lead.id}/notes`)
      .set(auth(sellerA))
      .send({ text: 'Autor original' })
      .expect(201);
    const latest = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    await api()
      .patch(`/crm/leads/${lead.id}/assignment`)
      .set(auth(admin))
      .send({ assignedToId: sellerBId, version: latest.version })
      .expect(200);
    await api()
      .patch(`/crm/leads/${lead.id}`)
      .set(auth(admin))
      .send({ name: 'Obsoleto', version: latest.version })
      .expect(409);
    await api().get(`/crm/leads/${lead.id}`).set(auth(sellerA)).expect(404);
    const invisible = await api()
      .get(`/crm/tasks?leadId=${lead.id}`)
      .set(auth(sellerA))
      .expect(200);
    expect((invisible.body as { total: number }).total).toBe(0);
    const visible = await api()
      .get(`/crm/tasks?leadId=${lead.id}`)
      .set(auth(sellerB))
      .expect(200);
    expect((visible.body as { total: number }).total).toBe(2);
    expect(
      (await db.commercialTask.findUniqueOrThrow({ where: { id: task.id } }))
        .ownerId,
    ).toBe(sellerBId);
    expect(
      (await db.commercialTask.findUniqueOrThrow({ where: { id: task.id } }))
        .createdById,
    ).toBe(sellerAId);
    expect(
      (
        await db.commercialTask.findUniqueOrThrow({
          where: { id: complete.id },
        })
      ).ownerId,
    ).toBe(sellerAId);
    expect(
      (await db.leadNote.findFirstOrThrow({ where: { leadId: lead.id } }))
        .authorId,
    ).toBe(sellerAId);
    await api()
      .patch(`/crm/tasks/${task.id}`)
      .set(auth(sellerB))
      .send({ version: task.version, title: 'Obsoleto' })
      .expect(409);
    const current = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    const edits = await Promise.all(
      ['PROSPECT', 'WHATSAPP'].map((status) =>
        api()
          .patch(`/crm/leads/${lead.id}/status`)
          .set(auth(sellerB))
          .send({ version: current.version, status }),
      ),
    );
    expect(edits.map((response) => response.status).sort()).toEqual([200, 409]);
  });

  it('keeps independent tasks private and handles Buenos Aires date boundaries', async () => {
    const task = (
      await api()
        .post('/crm/tasks')
        .set(auth(sellerA))
        .send(taskValues)
        .expect(201)
    ).body as CommercialTask;
    await api()
      .post('/crm/tasks')
      .set(auth(sellerA))
      .send({ ...taskValues, ownerId: sellerBId })
      .expect(403);
    const previous = await api()
      .get('/crm/tasks?from=2026-11-02T03:00:00Z&to=2026-11-03T03:00:00Z')
      .set(auth(sellerA))
      .expect(200);
    expect(task.createdById).toBe(sellerAId);
    expect(
      (previous.body as { items: CommercialTask[] }).items.some(
        (item: CommercialTask) => item.id === task.id,
      ),
    ).toBe(true);
    const next = await api()
      .get('/crm/tasks?from=2026-11-03T03:00:00Z&to=2026-11-04T03:00:00Z')
      .set(auth(sellerA))
      .expect(200);
    expect(
      (next.body as { items: CommercialTask[] }).items.some(
        (item: CommercialTask) => item.id === task.id,
      ),
    ).toBe(false);
    await api()
      .patch(`/crm/tasks/${task.id}`)
      .set(auth(sellerB))
      .send({ version: task.version, completed: true })
      .expect(404);
    await api()
      .get('/crm/tasks?from=2026-11-04T00:00:00Z&to=2026-11-03T00:00:00Z')
      .set(auth(admin))
      .expect(400);
    await api()
      .post('/crm/tasks')
      .set(auth(sellerA))
      .send({ ...taskValues, dueAt: '2026-11-02T09:00:00' })
      .expect(400);
    await api()
      .post('/crm/tasks')
      .set(auth(sellerA))
      .send({ ...taskValues, duration: 120 })
      .expect(400);
    await api()
      .patch(`/crm/tasks/${task.id}`)
      .set(auth(sellerA))
      .send({ version: task.version, title: null })
      .expect(400);
  });

  it('preserves inactive source history and enforces contact and version validation', async () => {
    await api()
      .post('/auth/register')
      .set(auth(admin))
      .send({ email: 'weak@example.com', password: 'short' })
      .expect(400);
    await api()
      .get('/crm/leads?page=99999999999999999')
      .set(auth(admin))
      .expect(400);
    const source = (
      await api()
        .post('/crm/sources')
        .set(auth(admin))
        .send({ name: 'Base sintética' })
        .expect(201)
    ).body as { id: string };
    const lead = (
      await api()
        .post('/crm/leads')
        .set(auth(admin))
        .send({
          name: 'Base histórica',
          email: 'lead@example.com',
          sourceId: source.id,
        })
        .expect(201)
    ).body as Lead;
    await api()
      .patch(`/crm/sources/${source.id}`)
      .set(auth(admin))
      .send({ isActive: false })
      .expect(200);
    await api().get(`/crm/leads/${lead.id}`).set(auth(admin)).expect(200);
    await api()
      .post('/crm/leads')
      .set(auth(admin))
      .send({
        name: 'Origen desactivado',
        phone: 'Sintético',
        sourceId: source.id,
      })
      .expect(400);
    await api()
      .post('/crm/leads')
      .set(auth(admin))
      .send({ name: 'Sin contacto', sourceId })
      .expect(400);
    await api()
      .patch(`/crm/leads/${lead.id}`)
      .set(auth(admin))
      .send({ email: '', version: lead.version })
      .expect(400);
    await api()
      .patch(`/crm/leads/${lead.id}`)
      .set(auth(admin))
      .send({ name: null, version: lead.version })
      .expect(400);
    await api()
      .patch(`/crm/users/${sellerAId}`)
      .set(auth(admin))
      .send({ isActive: null })
      .expect(400);
    await api()
      .patch(`/crm/users/${adminId}`)
      .set(auth(admin))
      .send({ isActive: false })
      .expect(400);
    await api()
      .patch(`/crm/leads/${lead.id}/status`)
      .set(auth(admin))
      .send({ status: 'CLOSED', version: lead.version })
      .expect(400);
    await api().delete(`/crm/leads/${lead.id}`).set(auth(admin)).expect(400);
    await api().get('/crm/leads/export').set(auth(sellerA)).expect(400);
  });

  it('shows all note authors to the assigned seller and keeps stage age tied to movements', async () => {
    const name = `Pipeline ${randomUUID()}`;
    const commercialStartedAt = new Date(Date.now() - 5 * 86_400_000);
    const lead = await db.lead.create({
      data: { name, sourceId, assignedToId: sellerAId, commercialStartedAt },
    });
    const pipelinePath = `/crm/pipeline?q=${encodeURIComponent(name)}`;
    const read = (token: string) =>
      api().get(pipelinePath).set(auth(token)).expect(200);
    const notesPath = `/crm/leads/${lead.id}/notes`;

    expect((await read(sellerA)).body).toMatchObject({
      items: [
        {
          id: lead.id,
          latestNote: null,
          stageEnteredAt: commercialStartedAt.toISOString(),
        },
      ],
      total: 1,
    });
    await api()
      .post(notesPath)
      .set(auth(sellerB))
      .send({ text: 'Ajena' })
      .expect(404);
    const sellerNote = await api()
      .post(notesPath)
      .set(auth(sellerA))
      .send({ text: 'Primera nota' })
      .expect(201);
    const note = await api()
      .post(notesPath)
      .set(auth(admin))
      .send({ text: 'Nota del administrador' })
      .expect(201);
    const noteId = (note.body as { id: string }).id;
    const stageEntry = {
      id: lead.id,
      latestNote: { id: noteId, text: 'Nota del administrador' },
    };
    const expectNoteHistory = async (token: string) => {
      const response = await api().get(notesPath).set(auth(token)).expect(200);
      expect(response.body).toMatchObject({
        total: 2,
        items: [
          {
            id: noteId,
            text: 'Nota del administrador',
            author: { id: adminId },
          },
          {
            id: (sellerNote.body as { id: string }).id,
            text: 'Primera nota',
            author: { id: sellerAId },
          },
        ],
      });
    };
    await expectNoteHistory(sellerA);
    await api().get(notesPath).set(auth(sellerB)).expect(404);
    for (const token of [sellerA, admin]) {
      expect((await read(token)).body).toMatchObject({
        items: [
          {
            ...stageEntry,
            stageEnteredAt: commercialStartedAt.toISOString(),
            version: lead.version + 2,
          },
        ],
      });
    }
    expect((await read(sellerB)).body).toMatchObject({ items: [], total: 0 });

    await api()
      .patch(`/crm/pipeline/${lead.id}`)
      .set(auth(sellerA))
      .send({ version: lead.version + 2, stage: 'CONTACTED' })
      .expect(200);
    const movement = await db.commercialMovement.findFirstOrThrow({
      where: { leadId: lead.id },
    });
    expect((await read(sellerA)).body).toMatchObject({
      items: [
        {
          ...stageEntry,
          commercialStage: 'CONTACTED',
          stageEnteredAt: movement.effectiveAt.toISOString(),
        },
      ],
    });
    await api()
      .patch(`/crm/leads/${lead.id}/assignment`)
      .set(auth(admin))
      .send({ version: lead.version + 3, assignedToId: sellerBId })
      .expect(200);
    await expectNoteHistory(sellerB);
    expect((await read(sellerB)).body).toMatchObject({
      items: [stageEntry],
      total: 1,
    });
    await api().get(notesPath).set(auth(sellerA)).expect(404);
    expect((await read(sellerA)).body).toMatchObject({ items: [], total: 0 });
    await api()
      .delete(`/crm/leads/${lead.id}`)
      .set(auth(admin))
      .send({ version: lead.version + 4 })
      .expect(200);
  });

  it('recovers pending distribution after restart and revokes inactive accounts', async () => {
    await api()
      .patch(`/crm/users/${sellerAId}`)
      .set(auth(admin))
      .send({ receivesLeads: false })
      .expect(200);
    await api()
      .patch(`/crm/users/${sellerBId}`)
      .set(auth(admin))
      .send({ receivesLeads: false })
      .expect(200);
    const pending = (
      await api()
        .post('/crm/leads')
        .set(auth(admin))
        .send({ name: 'Recuperar al reiniciar', phone: 'Sintético', sourceId })
        .expect(201)
    ).body as Lead;
    // Simulate an interrupted enable operation; persisted pool state survives.
    await db.user.update({
      where: { id: sellerAId },
      data: { receivesLeads: true },
    });
    await crm.onModuleDestroy();
    const restarted = new CrmService(
      app.get(AccountsService),
      app.get(PrismaService),
    );
    restarted.onModuleInit();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (
        (await db.lead.findUniqueOrThrow({ where: { id: pending.id } }))
          .assignedToId
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await restarted.onModuleDestroy();
    expect(
      (await db.lead.findUniqueOrThrow({ where: { id: pending.id } }))
        .assignedToId,
    ).toBe(sellerAId);
    expect(
      await db.leadActivity.count({
        where: { leadId: pending.id, kind: 'assigned' },
      }),
    ).toBe(1);
    await api()
      .patch(`/crm/users/${sellerAId}`)
      .set(auth(admin))
      .send({ isActive: false })
      .expect(400);
    await api()
      .post(`/users/${sellerAId}/deactivate`)
      .set(auth(admin))
      .send({
        version: (await db.user.findUniqueOrThrow({ where: { id: sellerAId } }))
          .version,
        replacementId: sellerBId,
      })
      .expect(201);
    await api().get('/crm/leads').set(auth(sellerA)).expect(401);
    expect(await db.refreshToken.count({ where: { userId: sellerAId } })).toBe(
      0,
    );
    await api().get(`/crm/leads/${pending.id}`).set(auth(admin)).expect(200);
  });
  it('pauses reception across role changes using the same allocation lock', async () => {
    const adminRole = await db.role.findUniqueOrThrow({
      where: { name: 'ADMIN' },
    });
    const vendorRole = await db.role.findUniqueOrThrow({
      where: { name: 'VENDEDOR' },
    });
    await api()
      .patch(`/crm/users/${sellerBId}`)
      .set(auth(admin))
      .send({ receivesLeads: true })
      .expect(200);
    await api()
      .patch(`/users/${sellerBId}/roles`)
      .set(auth(admin))
      .send({ roleIds: [adminRole.id] })
      .expect(400);
    await api()
      .post(`/users/${sellerAId}/restore`)
      .set(auth(admin))
      .send({
        version: (await db.user.findUniqueOrThrow({ where: { id: sellerAId } }))
          .version,
      })
      .expect(201);
    await api()
      .patch(`/users/${sellerBId}`)
      .set(auth(admin))
      .send({
        version: (await db.user.findUniqueOrThrow({ where: { id: sellerBId } }))
          .version,
        role: 'ADMIN',
        replacementId: sellerAId,
      })
      .expect(200);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: sellerBId } }))
        .receivesLeads,
    ).toBe(false);
    await api()
      .patch(`/users/${sellerBId}/roles`)
      .set(auth(admin))
      .send({ roleIds: [vendorRole.id] })
      .expect(200);
    const lead = (
      await api()
        .post('/crm/leads')
        .set(auth(admin))
        .send({ name: 'Después de cambiar rol', phone: 'Sintético', sourceId })
        .expect(201)
    ).body as Lead;
    expect(lead.assignedToId).toBeNull();
    await api()
      .patch(`/crm/users/${sellerBId}`)
      .set(auth(admin))
      .send({ receivesLeads: true })
      .expect(200);
    expect(
      (await db.lead.findUniqueOrThrow({ where: { id: lead.id } }))
        .assignedToId,
    ).toBe(sellerBId);
  });
  it('includes admins in allocation only while reception is enabled', async () => {
    await db.user.updateMany({ data: { receivesLeads: false } });
    const create = async (name: string) =>
      (
        await api()
          .post('/crm/leads')
          .set(auth(admin))
          .send({ name, phone: 'Sintético admin', sourceId })
          .expect(201)
      ).body as Lead;
    const pending = await create('Pendiente para administrador');
    expect(pending.assignedToId).toBeNull();
    await api()
      .patch(`/crm/users/${adminId}`)
      .set(auth(admin))
      .send({ receivesLeads: true })
      .expect(200);
    expect(
      (await db.lead.findUniqueOrThrow({ where: { id: pending.id } }))
        .assignedToId,
    ).toBe(adminId);
    const assigned = await create('Nuevo para administrador');
    expect(assigned.assignedToId).toBe(adminId);
    await api()
      .patch(`/crm/users/${sellerBId}`)
      .set(auth(admin))
      .send({ receivesLeads: true })
      .expect(200);
    expect((await create('Turno compartido vendedor')).assignedToId).toBe(
      sellerBId,
    );
    expect((await create('Turno compartido administrador')).assignedToId).toBe(
      adminId,
    );
    await api()
      .patch(`/crm/users/${sellerBId}`)
      .set(auth(admin))
      .send({ receivesLeads: false })
      .expect(200);

    await api()
      .patch(`/crm/users/${adminId}`)
      .set(auth(admin))
      .send({ receivesLeads: false })
      .expect(200);
    expect(
      (await create('Pendiente con administrador pausado')).assignedToId,
    ).toBeNull();
    expect(
      (await db.lead.findUniqueOrThrow({ where: { id: assigned.id } }))
        .assignedToId,
    ).toBe(adminId);
    const login = await api()
      .post('/auth/login')
      .send({ email: 'b@example.com', password })
      .expect(200);
    const vendorToken = (login.body as { accessToken: string }).accessToken;
    await api()
      .patch(`/crm/users/${adminId}`)
      .set(auth(vendorToken))
      .send({ receivesLeads: true })
      .expect(403);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: adminId } }))
        .receivesLeads,
    ).toBe(false);
  });
  it('persists modes, excludes sold/disqualified portfolios and serializes strict turns', async () => {
    await crm.onModuleDestroy();
    const snapshot = await db.user.findMany({
      select: { id: true, receivesLeads: true },
    });
    const role = await db.role.findUniqueOrThrow({
      where: { name: 'VENDEDOR' },
    });
    const participants = await Promise.all(
      ['a', 'b', 'c'].map((name) =>
        db.user.create({
          data: {
            email: `allocation-${name}@example.test`,
            password: bcrypt.hashSync(password, 4),
            createdAt: new Date(
              `2026-01-0${name === 'a' ? 1 : name === 'b' ? 2 : 3}T00:00:00Z`,
            ),
            roles: { create: { roleId: role.id } },
          },
        }),
      ),
    );
    const [a, b, c] = participants;
    const setMode = (ignoreWorkload: boolean) =>
      api()
        .patch('/crm/assignment-settings')
        .set(auth(admin))
        .send({ ignoreWorkload })
        .expect(200);
    const create = async () =>
      (
        await api()
          .post('/crm/leads')
          .set(auth(admin))
          .send({
            name: 'Reparto sintético',
            email: `${randomUUID()}@example.test`,
            sourceId,
          })
          .expect(201)
      ).body as Lead;
    try {
      // Finish pre-existing pending work before measuring this isolated pool.
      await db.user.updateMany({ data: { receivesLeads: false } });
      await db.user.update({
        where: { id: adminId },
        data: { receivesLeads: true },
      });
      await crm.distributePending();
      await db.user.update({
        where: { id: adminId },
        data: { receivesLeads: false },
      });
      await db.user.updateMany({
        where: { id: { in: [a.id, b.id] } },
        data: { receivesLeads: true },
      });
      await db.assignmentState.update({
        where: { id: 1 },
        data: { lastUserId: null, lastUserCreated: null },
      });
      await db.lead.createMany({
        data: Array.from({ length: 100 }, () => ({
          name: 'Cartera sintética',
          sourceId,
          assignedToId: a.id,
        })),
      });
      await setMode(true);
      const first = await create();
      expect(first.assignedToId).toBe(a.id);
      // Reconstructing the service must not reset the durable cursor.
      const restarted = new CrmService(
        app.get(AccountsService),
        app.get(PrismaService),
      );
      await restarted.distributePending();
      const next = await create();
      expect(next.assignedToId).toBe(b.id);
      const concurrent = await Promise.all(Array.from({ length: 8 }, create));
      // Request/transaction start timestamps do not define lock acquisition order.
      expect(
        concurrent.filter((lead) => lead.assignedToId === a.id),
      ).toHaveLength(4);
      expect(
        concurrent.filter((lead) => lead.assignedToId === b.id),
      ).toHaveLength(4);
      expect(
        await db.leadActivity.count({
          where: {
            kind: 'assigned',
            leadId: { in: concurrent.map((lead) => lead.id) },
          },
        }),
      ).toBe(8);
      // Manual assignments do not advance the cursor.
      await api()
        .patch(`/crm/leads/${first.id}/assignment`)
        .set(auth(admin))
        .send({ assignedToId: b.id, version: first.version })
        .expect(200);
      expect((await create()).assignedToId).toBe(a.id);
      await db.user.update({
        where: { id: c.id },
        data: { receivesLeads: true },
      });
      const three = [];
      for (let i = 0; i < 6; i++) three.push((await create()).assignedToId);
      expect(three).toEqual([b.id, c.id, a.id, b.id, c.id, a.id]);
      // An aborted allocation must not consume a turn.
      await expect(
        crm.write(async (tx) => {
          await crm.createSystemLeadInTransaction(tx, {
            name: 'Abortado',
            sourceId,
            email: 'rollback@example.test',
          });
          throw new Error('synthetic rollback');
        }),
      ).rejects.toThrow('synthetic rollback');
      expect((await create()).assignedToId).toBe(b.id);
      await db.user.updateMany({
        where: { id: { in: [a.id, b.id, c.id] } },
        data: { receivesLeads: false },
      });
      const pending = [];
      for (let i = 0; i < 4; i++) pending.push(await create());
      expect(pending.every((lead) => lead.assignedToId === null)).toBe(true);
      await db.user.updateMany({
        where: { id: { in: [a.id, b.id] } },
        data: { receivesLeads: true },
      });
      await restarted.distributePending();
      const distributed = await db.lead.findMany({
        where: { id: { in: pending.map((lead) => lead.id) } },
      });
      expect(
        pending.map(
          (lead) => distributed.find((row) => row.id === lead.id)?.assignedToId,
        ),
      ).toEqual([a.id, b.id, a.id, b.id]);
      await setMode(false);
      expect((await create()).assignedToId).toBe(b.id);
      // A's large portfolio stops counting in Venta or No califica.
      await db.lead.updateMany({
        where: { assignedToId: a.id },
        data: { commercialStage: 'PROPOSAL' },
      });
      const disqualified = await db.lead.create({
        data: {
          name: 'No califica sintético',
          sourceId,
          assignedToId: a.id,
          commercialStage: 'CLOSED',
        },
      });
      await db.lead.createMany({
        data: ['HISTORICAL', 'UNCLASSIFIED'].map((portfolioClass) => ({
          name: 'Fuera de gestión',
          sourceId,
          assignedToId: a.id,
          portfolioClass: portfolioClass as 'HISTORICAL' | 'UNCLASSIFIED',
        })),
      });
      expect((await create()).assignedToId).toBe(a.id);
      // Reopening restores load; changing lead status alone does not remove it.
      await db.lead.updateMany({
        where: { assignedToId: a.id, commercialStage: 'PROPOSAL' },
        data: { commercialStage: 'CONTACTED', status: 'ALREADY_CONTRACTED' },
      });
      await db.lead.update({
        where: { id: disqualified.id },
        data: { commercialStage: 'NEW' },
      });
      expect((await create()).assignedToId).toBe(b.id);
      await db.lead.updateMany({
        where: { assignedToId: { in: [a.id, b.id] } },
        data: { commercialStage: 'CLOSED' },
      });
      const balanced = [];
      for (let i = 0; i < 4; i++) balanced.push((await create()).assignedToId);
      expect(balanced).toEqual([a.id, b.id, a.id, b.id]);
      const beforeAudit = await db.assignmentSettingsAudit.count();
      await setMode(false);
      expect(await db.assignmentSettingsAudit.count()).toBe(beforeAudit);
      await setMode(true);
      expect(
        await db.assignmentSettingsAudit.findFirst({
          orderBy: { createdAt: 'desc' },
        }),
      ).toMatchObject({
        actorId: adminId,
        previousValue: false,
        newValue: true,
      });
      const login = await api()
        .post('/auth/login')
        .send({ email: a.email, password })
        .expect(200);
      const token = (login.body as { accessToken: string }).accessToken;
      await api().get('/crm/assignment-settings').set(auth(token)).expect(403);
      await api()
        .patch('/crm/assignment-settings')
        .set(auth(token))
        .send({ ignoreWorkload: false })
        .expect(403);
      await api().get('/crm/assignment-settings').expect(401);
      await api()
        .patch('/crm/assignment-settings')
        .set(auth(admin))
        .send({ ignoreWorkload: 'true' })
        .expect(400);
      await api()
        .patch('/crm/assignment-settings')
        .set(auth(admin))
        .send({ ignoreWorkload: null })
        .expect(400);
      await api()
        .patch('/crm/assignment-settings')
        .set(auth(admin))
        .send({})
        .expect(400);
      await expect(
        crm.assignmentSettings({
          id: a.id,
          email: a.email,
          roles: ['VENDEDOR'],
          permissions: [],
        }),
      ).rejects.toThrow('Administrative access required');
      await expect(
        crm.updateAssignmentSettings(
          { ignoreWorkload: false },
          { id: a.id, email: a.email, roles: ['VENDEDOR'], permissions: [] },
        ),
      ).rejects.toThrow('Administrative access required');
      expect(
        (
          await api()
            .get('/crm/assignment-settings')
            .set(auth(admin))
            .expect(200)
        ).body,
      ).toEqual({ ignoreWorkload: true });
    } finally {
      await db.user.updateMany({
        where: { id: { in: participants.map((user) => user.id) } },
        data: { receivesLeads: false },
      });
      for (const user of snapshot)
        await db.user.update({
          where: { id: user.id },
          data: { receivesLeads: user.receivesLeads },
        });
      await setMode(true);
    }
  });
});
