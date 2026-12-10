import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { validate } from 'class-validator';
import { CrmService } from './crm.service';
import { ManualLeadDto } from './duplicate-review.dto';
import type { AccountsService } from '../users/accounts.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('Manual lead creation assignment', () => {
  const admin = {
    id: 'admin',
    email: 'admin@example.test',
    roles: ['ADMIN'],
    permissions: [],
  };
  const responsibleId = '11111111-1111-4111-8111-111111111111';
  const values = {
    name: 'Lead sintético',
    email: 'lead@example.test',
    sourceId: responsibleId,
  };

  function setup() {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 1 }]),
      leadSource: {
        findFirst: jest.fn().mockResolvedValue({ id: values.sourceId }),
      },
      user: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: responsibleId, receivesLeads: false }),
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: responsibleId, createdAt: new Date(0) }]),
      },
      assignmentState: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ ignoreWorkload: true }),
        update: jest.fn().mockResolvedValue({}),
      },
      lead: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...data, id: 'new-lead', version: 1 }),
        ),
      },
      leadActivity: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn((run: (value: typeof tx) => unknown) =>
        Promise.resolve(run(tx)),
      ),
    };
    const service = new CrmService(
      {} as AccountsService,
      prisma as unknown as PrismaService,
    );
    return { tx, prisma, service };
  }

  it('persists an explicit active responsible, audits the actor and preserves the rotation cursor', async () => {
    const { service, tx } = setup();
    // Manual assignment also works while automatic distribution has older pending leads.
    tx.lead.count.mockResolvedValue(2);
    const result = await service.createLead(
      { ...values, assignedToId: responsibleId, reviewToken: 'a'.repeat(64) },
      admin,
    );
    expect(result.assignedToId).toBe(responsibleId);
    expect(tx.user.findFirst).toHaveBeenCalledWith({
      where: {
        id: responsibleId,
        isActive: true,
        deletedAt: null,
        roles: { some: { role: { name: { in: ['ADMIN', 'VENDEDOR'] } } } },
      },
    });
    expect(tx.assignmentState.update).not.toHaveBeenCalled();
    expect(tx.user.findMany).not.toHaveBeenCalled();
    expect(tx.leadActivity.create).toHaveBeenCalledWith({
      data: {
        leadId: 'new-lead',
        actorId: admin.id,
        kind: 'assigned',
        detail: {
          assignedToId: responsibleId,
          automatic: false,
          leadVersion: 1,
        },
      },
    });
    expect(tx.lead.create.mock.calls[0][0].data).not.toHaveProperty(
      'reviewToken',
    );
  });

  it('retains automatic distribution when no responsible is selected', async () => {
    const { service, tx } = setup();
    const result = await service.createLead(values, admin);
    expect(result.assignedToId).toBe(responsibleId);
    expect(tx.assignmentState.update).toHaveBeenCalled();
    expect(tx.leadActivity.create).toHaveBeenCalledWith({
      data: {
        leadId: 'new-lead',
        actorId: null,
        kind: 'assigned',
        detail: {
          assignedToId: responsibleId,
          automatic: true,
          leadVersion: 1,
        },
      },
    });
  });

  it('rejects an unavailable responsible before inserting a lead', async () => {
    const { service, tx } = setup();
    tx.user.findFirst.mockResolvedValue(null);
    await expect(
      service.createLead({ ...values, assignedToId: responsibleId }, admin),
    ).rejects.toThrow(BadRequestException);
    expect(tx.lead.create).not.toHaveBeenCalled();
    expect(tx.assignmentState.update).not.toHaveBeenCalled();
  });

  it('rejects sellers even when they provide a responsible id', async () => {
    const { service, prisma } = setup();
    await expect(
      service.createLead(
        { ...values, assignedToId: responsibleId },
        {
          ...admin,
          roles: ['VENDEDOR'],
        },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([null, '', 'invalid-id'])(
    'rejects invalid responsible input: %s',
    async (assignedToId) => {
      const errors = await validate(
        Object.assign(new ManualLeadDto(), values, { assignedToId }),
      );
      expect(errors.some((error) => error.property === 'assignedToId')).toBe(
        true,
      );
    },
  );

  it.each([undefined, responsibleId])(
    'accepts optional responsible input: %s',
    async (assignedToId) => {
      expect(
        await validate(
          Object.assign(new ManualLeadDto(), values, { assignedToId }),
        ),
      ).toEqual([]);
    },
  );
});
