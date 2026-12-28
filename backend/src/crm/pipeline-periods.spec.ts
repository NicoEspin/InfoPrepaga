import { CrmService } from './crm.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { AccountsService } from '../users/accounts.service';
import { managementClass, pipelineMonth } from './pipeline-periods';
import { stageNamesForVersion, metrics } from '../reports/report-calculation';
describe('Monthly management contracts', () => {
  it('changes month at Buenos Aires midnight, not UTC midnight', () => {
    expect(pipelineMonth(new Date('2026-12-01T02:59:59.999Z'))).toBe('2026-11');
    expect(pipelineMonth(new Date('2026-12-01T03:00:00Z'))).toBe('2026-12');
  });
  it('does not reactivate pending classification or a previous period', () => {
    const current = pipelineMonth();
    expect(
      managementClass({
        portfolioClass: 'UNCLASSIFIED',
        pipelineParticipations: [{ month: current }],
      }),
    ).toBe('UNCLASSIFIED');
    expect(
      managementClass({
        portfolioClass: 'ACTIVE',
        pipelineParticipations: [{ month: '2020-01' }],
      }),
    ).toBe('HISTORICAL');
    expect(
      managementClass({
        portfolioClass: 'ACTIVE',
        pipelineParticipations: [{ month: current }],
      }),
    ).toBe('ACTIVE');
  });
  it('keeps saved report labels and excludes No interesa from sales', () => {
    for (const version of [1, 2, 3])
      expect(stageNamesForVersion(version)).not.toHaveProperty(
        'NOT_INTERESTED',
      );
    expect(stageNamesForVersion(4).NOT_INTERESTED).toBe('No interesa');
    const result = metrics(
      [
        {
          population: 'A',
          sourceId: null,
          responsibleId: null,
          stage: 'NOT_INTERESTED',
          won: false,
          count: 1,
        },
      ],
      [],
      false,
    );
    expect(result).toMatchObject({
      entered: 1,
      cohortClosures: 0,
      periodClosures: 0,
      stages: { NOT_INTERESTED: 1 },
    });
  });
});

describe('Pipeline initialization guard', () => {
  it('refuses enabled startup before the initialization has been verified', async () => {
    const previous = process.env.PIPELINE_PERIODS_ENABLED;
    process.env.PIPELINE_PERIODS_ENABLED = 'true';
    try {
      const prisma = {
        pipelinePeriodState: {
          findUnique: jest.fn().mockResolvedValue({ ready: false }),
        },
      };
      const service = new CrmService(
        {} as AccountsService,
        prisma as unknown as PrismaService,
      );
      await expect(service.onModuleInit()).rejects.toThrow(
        'Initialize and verify',
      );
    } finally {
      if (previous === undefined) delete process.env.PIPELINE_PERIODS_ENABLED;
      else process.env.PIPELINE_PERIODS_ENABLED = previous;
    }
  });
});
