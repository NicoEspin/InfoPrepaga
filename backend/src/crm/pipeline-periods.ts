import type { Prisma } from '@prisma/client';
import { buenosAiresDay } from '../common/buenos-aires-calendar';

export function pipelinePeriodsEnabled() {
  return process.env.PIPELINE_PERIODS_ENABLED === 'true';
}
export function pipelineMonth(now = new Date()) {
  return buenosAiresDay(now).slice(0, 7);
}
export function currentPipelineWhere(
  month = pipelineMonth(),
): Prisma.LeadWhereInput {
  return {
    portfolioClass: 'ACTIVE',
    pipelineParticipations: { some: { month } },
  };
}
export function managementWhere(
  value: string,
  month = pipelineMonth(),
): Prisma.LeadWhereInput {
  if (value === 'ALL') return {};
  if (value === 'UNCLASSIFIED') return { portfolioClass: 'UNCLASSIFIED' };
  if (value === 'ACTIVE') return currentPipelineWhere(month);
  return {
    NOT: {
      OR: [{ portfolioClass: 'UNCLASSIFIED' }, currentPipelineWhere(month)],
    },
  };
}
export function managementClass(lead: {
  portfolioClass: string;
  pipelineParticipations?: { month: string }[];
}) {
  if (lead.portfolioClass === 'UNCLASSIFIED') return 'UNCLASSIFIED' as const;
  return lead.portfolioClass === 'ACTIVE' &&
    lead.pipelineParticipations?.some((p) => p.month === pipelineMonth())
    ? ('ACTIVE' as const)
    : ('HISTORICAL' as const);
}
