import { NotFoundException } from '@nestjs/common';
import { CrmService } from './crm.service';
import { PageDto, HistoryQueryDto } from './crm.dto';
import type { AccountsService } from '../users/accounts.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('Lead profile history and notes', () => {
  const seller = {
    id: 'seller',
    email: 'seller@example.test',
    roles: ['VENDEDOR'],
    permissions: [],
  };
  function setup(visible = true) {
    const tx = {
      lead: {
        findFirst: jest.fn().mockResolvedValue(visible ? { id: 'lead' } : null),
      },
      leadNote: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'note', text: 'Nota existente' }]),
        count: jest.fn().mockResolvedValue(12),
      },
      leadActivity: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'first',
            kind: 'assigned',
            detail: { assignedToId: 'previous-owner' },
          },
          {
            id: 'second',
            kind: 'assigned',
            detail: { assignedToId: 'new-owner' },
          },
          { id: 'missing', kind: 'assigned', detail: {} },
          {
            id: 'deleted',
            kind: 'assigned',
            detail: { assignedToId: 'missing-user' },
          },
        ]),
        count: jest.fn().mockResolvedValue(4),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'previous-owner',
            firstName: 'Anterior',
            lastName: 'Responsable',
            email: 'old@example.test',
          },
          {
            id: 'new-owner',
            firstName: null,
            lastName: null,
            email: 'new@example.test',
          },
        ]),
      },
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
    return { service, tx };
  }

  it('lists existing notes with author, newest first, and independent pagination', async () => {
    const { service, tx } = setup();
    const result = await service.notes(
      'lead',
      { ...new PageDto(), page: 2, pageSize: 10 },
      seller,
    );
    expect(tx.lead.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 'lead' }, { assignedToId: seller.id }] },
      }),
    );
    expect(tx.leadNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { leadId: 'lead' },
        include: {
          author: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(result).toMatchObject({ total: 12, page: 2, pageSize: 10 });
    expect(tx.leadActivity.findMany).not.toHaveBeenCalled();
  });

  it('filters notes before counting/paginating and resolves each historical recipient', async () => {
    const { service, tx } = setup();
    const result = await service.history(
      'lead',
      { ...new HistoryQueryDto(), excludeNotes: 'true' },
      seller,
    );
    const where = { leadId: 'lead', kind: { not: 'note' } };
    expect(tx.leadActivity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
    expect(tx.leadActivity.count).toHaveBeenCalledWith({ where });
    expect(result.items.map((entry) => entry.assignedToName)).toEqual([
      'Anterior Responsable',
      'new@example.test',
      null,
      null,
    ]);
    expect(tx.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('preserves unfiltered history for existing clients', async () => {
    const { service, tx } = setup();
    await service.history('lead', new HistoryQueryDto(), seller);
    expect(tx.leadActivity.count).toHaveBeenCalledWith({
      where: { leadId: 'lead' },
    });
  });

  it.each(['notes', 'history'] as const)(
    'denies %s for another vendor before querying child data',
    async (method) => {
      const { service, tx } = setup(false);
      await expect(
        service[method]('lead', new PageDto(), seller),
      ).rejects.toThrow(NotFoundException);
      expect(tx.lead.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: 'lead' }, { assignedToId: seller.id }] },
        }),
      );
      expect(tx.leadNote.findMany).not.toHaveBeenCalled();
      expect(tx.leadNote.count).not.toHaveBeenCalled();
      expect(tx.leadActivity.findMany).not.toHaveBeenCalled();
      expect(tx.leadActivity.count).not.toHaveBeenCalled();
      expect(tx.user.findMany).not.toHaveBeenCalled();
    },
  );
});
