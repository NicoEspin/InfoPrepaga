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
          },
          { id: 'empty', phone: null, status: 'NEW', tasks: [] },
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
    };
  }

  it.each([seller, { ...seller, roles: ['ADMIN'] }])(
    'returns minimal pending activity data for $roles',
    async (actor) => {
      const { service, tx, activity } = setup();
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
      });
      expect(result.items[1].nextActivity).toBeNull();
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
      expect(countCalls[0][0].where).toEqual(args.where);
    },
  );
});
