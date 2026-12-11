import { PipelineService } from './pipeline.service';
import { PipelineQueryDto } from './pipeline.dto';
import type { PrismaService } from '../prisma/prisma.service';
import type { CrmService } from './crm.service';
import type { Prisma } from '@prisma/client';

describe('Pipeline card data', () => {
  const seller = {
    id: 'seller',
    email: 'seller@example.test',
    roles: ['VENDEDOR'],
    permissions: [],
  };

  function setup() {
    const commercialStartedAt = new Date('2026-01-01T09:00:00Z');
    const effectiveAt = new Date('2026-01-03T09:00:00Z');
    const note = { id: 'note', text: 'Pidió una cotización' };
    const activity = {
      id: 'task',
      title: 'Llamar',
      dueAt: new Date('2026-01-01T12:00:00Z'),
    };
    const tx = {
      lead: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'lead',
            phone: '+5491112345678',
            status: 'NEW',
            tasks: [activity],
            commercialStartedAt,
            movements: [{ effectiveAt }],
            notes: [note],
          },
          {
            id: 'empty',
            phone: null,
            status: 'NEW',
            tasks: [],
            commercialStartedAt,
            movements: [],
            notes: [],
          },
        ]),
        count: jest.fn().mockResolvedValue(2),
      },
    };
    const prisma = {
      $transaction: jest.fn((run: (value: typeof tx) => unknown) => run(tx)),
    };
    return {
      service: new PipelineService(
        prisma as unknown as PrismaService,
        {} as CrmService,
      ),
      tx,
      activity,
      note,
      commercialStartedAt,
      effectiveAt,
    };
  }

  it.each([seller, { ...seller, roles: ['ADMIN'] }])(
    'returns the latest note and stage entry for $roles',
    async (actor) => {
      const { service, tx, activity, note, commercialStartedAt, effectiveAt } =
        setup();
      const result = await service.list(
        Object.assign(new PipelineQueryDto(), {
          month: '2026-01',
          page: 1,
          pageSize: 50,
        }),
        actor,
      );
      expect(result.items[0]).toEqual({
        id: 'lead',
        phone: '+5491112345678',
        status: 'NEW',
        nextActivity: activity,
        latestNote: note,
        stageEnteredAt: effectiveAt,
      });
      expect(result.items[1]).toMatchObject({
        nextActivity: null,
        latestNote: null,
        stageEnteredAt: commercialStartedAt,
      });
      const scope = actor.roles.includes('ADMIN')
        ? {}
        : { assignedToId: actor.id };
      const calls = tx.lead.findMany.mock.calls as unknown as [
        Prisma.LeadFindManyArgs,
      ][];
      const countCalls = tx.lead.count.mock.calls as unknown as [
        Prisma.LeadCountArgs,
      ][];
      const args = calls[0][0];
      expect(args.where?.AND).toContainEqual(scope);
      expect(args.select?.phone).toBe(true);
      expect(args.select?.status).toBe(true);
      expect(args.select?.tasks).toEqual({
        where: { completedAt: null },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        take: 1,
        select: { id: true, title: true, dueAt: true },
      });
      expect(args.select?.notes).toEqual({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { id: true, text: true },
      });
      expect(args.select?.movements).toEqual({
        orderBy: [{ effectiveAt: 'desc' }, { leadVersion: 'desc' }],
        take: 1,
        select: { effectiveAt: true },
      });
      expect(countCalls[0][0].where).toEqual(args.where);
    },
  );
});

describe('Pipeline sales and discarded leads', () => {
  const seller = {
    id: 'seller',
    email: 'seller@example.test',
    roles: ['VENDEDOR'],
    permissions: [],
  };
  const admin = { ...seller, id: 'admin', roles: ['ADMIN'] };

  function setup(commercialStage = 'CLOSED', visible = true) {
    const lead = {
      id: 'lead',
      assignedToId: seller.id,
      sourceId: 'source',
      portfolioClass: 'ACTIVE',
      version: 3,
      commercialStage,
    };
    const tx = {
      lead: {
        findFirst: jest.fn().mockResolvedValue(visible ? lead : null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      commercialMovement: {
        create: jest.fn().mockResolvedValue({ id: 'movement' }),
      },
      leadActivity: { create: jest.fn().mockResolvedValue({}) },
    };
    const crm = {
      write: (run: (value: typeof tx) => unknown) => run(tx),
    };
    return {
      service: new PipelineService(
        {} as PrismaService,
        crm as unknown as CrmService,
      ),
      tx,
    };
  }

  it.each(['NEW', 'CONTACTED', 'FOLLOW_UP', 'PROPOSAL'] as const)(
    'lets the assigned seller recover No califica into %s and audits the original code',
    async (stage) => {
      const { service, tx } = setup();
      await expect(
        service.move('lead', { stage, version: 3 }, seller),
      ).resolves.toEqual({ id: 'lead', commercialStage: stage, version: 4 });
      expect(tx.lead.updateMany).toHaveBeenCalledWith({
        where: {
          AND: [{ id: 'lead', version: 3 }, { assignedToId: seller.id }],
        },
        data: { commercialStage: stage, version: { increment: 1 } },
      });
      expect(tx.commercialMovement.create.mock.calls[0]).toMatchObject([
        {
          data: {
            from: 'CLOSED',
            reason: 'Recuperación de lead desde No califica',
            to: stage,
            responsibleId: seller.id,
          },
        },
      ]);
      expect(tx.leadActivity.create.mock.calls[0]).toMatchObject([
        {
          data: {
            kind: 'commercial-stage',
          },
        },
      ]);
    },
  );

  it('allows discarding an assigned unsold lead without removing its data', async () => {
    const { service, tx } = setup('FOLLOW_UP');
    await service.move('lead', { stage: 'CLOSED', version: 3 }, seller);
    expect(tx.commercialMovement.create.mock.calls[0]).toMatchObject([
      {
        data: {
          from: 'FOLLOW_UP',
          to: 'CLOSED',
        },
      },
    ]);
  });

  it('requires ADMIN and a reason to leave Venta, including discarding a sale', async () => {
    const { service, tx } = setup('PROPOSAL');
    await expect(
      service.move('lead', { stage: 'CLOSED', version: 3 }, seller),
    ).rejects.toThrow();
    await expect(
      service.move('lead', { stage: 'CLOSED', version: 3 }, admin),
    ).rejects.toThrow('motivo');
    expect(tx.lead.updateMany).not.toHaveBeenCalled();
    await service.move(
      'lead',
      { stage: 'CLOSED', version: 3, reason: 'Corrección' },
      admin,
    );
    expect(tx.commercialMovement.create.mock.calls[0]).toMatchObject([
      {
        data: {
          from: 'PROPOSAL',
          to: 'CLOSED',
          reason: 'Corrección',
        },
      },
    ]);
  });

  it('rejects recovery of another seller’s lead before writing', async () => {
    const { service, tx } = setup('CLOSED', false);
    await expect(
      service.move('lead', { stage: 'NEW', version: 3 }, seller),
    ).rejects.toThrow('no encontrado');
    expect(tx.lead.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'lead' }, { assignedToId: seller.id }] },
    });
    expect(tx.lead.updateMany).not.toHaveBeenCalled();
  });

  it('rejects stale versions without creating a movement', async () => {
    const { service, tx } = setup();
    await expect(
      service.move('lead', { stage: 'NEW', version: 2 }, seller),
    ).rejects.toThrow('cambió');
    expect(tx.commercialMovement.create).not.toHaveBeenCalled();
  });
});
