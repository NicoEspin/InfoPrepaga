import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  pipelinePeriodsEnabled,
  pipelineMonth,
  currentPipelineWhere,
} from './pipeline-periods';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CrmService } from './crm.service';
import { leadScope } from './access';
import { assertAdmin } from '../common/authorization';
import {
  buenosAiresDay,
  buenosAiresMidnight,
} from '../common/buenos-aires-calendar';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { MovePipelineDto, PipelineQueryDto } from './pipeline.dto';
@Injectable()
export class PipelineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crm: CrmService,
  ) {}
  list(query: PipelineQueryDto, actor: AuthenticatedUser) {
    const currentMonth = buenosAiresDay(new Date()).slice(0, 7);
    const month = query.month ?? currentMonth;
    if (month > currentMonth)
      throw new BadRequestException('El mes no puede ser futuro');

    // Prisma represents PostgreSQL date-only fields as UTC calendar dates.
    const firstDay = new Date(`${month}-01T00:00:00Z`);
    const nextMonth = new Date(firstDay);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const where: Prisma.LeadWhereInput = {
      AND: [
        leadScope(actor),
        ...(pipelinePeriodsEnabled()
          ? [
              {
                pipelineParticipations: {
                  some: { month, ...(query.stage && { stage: query.stage }) },
                },
              },
              ...(month === currentMonth
                ? [{ portfolioClass: 'ACTIVE' as const }]
                : []),
            ]
          : [
              { portfolioClass: 'ACTIVE' as const },
              {
                OR: [
                  {
                    intakeMode: 'NEW' as const,
                    createdAt: {
                      gte: buenosAiresMidnight(firstDay),
                      lt: buenosAiresMidnight(nextMonth),
                    },
                  },
                  {
                    intakeMode: 'HISTORICAL' as const,
                    originDate: { gte: firstDay, lt: nextMonth },
                  },
                ],
              },
            ]),
        {
          ...(!pipelinePeriodsEnabled() &&
            query.stage && { commercialStage: query.stage }),
          ...(query.sourceId && { sourceId: query.sourceId }),
          ...(query.assignedToId && { assignedToId: query.assignedToId }),
          ...(query.q?.trim() && {
            name: { contains: query.q.trim(), mode: 'insensitive' },
          }),
        },
      ],
    };
    return this.prisma.$transaction(
      async (tx) => {
        const items = await tx.lead.findMany({
          where,
          select: {
            id: true,
            name: true,
            company: true,
            phone: true,
            status: true,
            version: true,
            commercialStage: true,
            commercialStartedAt: true,
            ...(pipelinePeriodsEnabled() && {
              pipelineParticipations: { where: { month }, take: 1 },
            }),
            movements: {
              orderBy: [{ effectiveAt: 'desc' }, { leadVersion: 'desc' }],
              take: 1,
              select: { effectiveAt: true },
            },
            notes: {
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { id: true, text: true },
            },
            source: { select: { id: true, name: true } },
            assignedTo: {
              select: { id: true, firstName: true, lastName: true },
            },
            tasks: {
              where: { completedAt: null },
              orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
              take: 1,
              select: { id: true, title: true, dueAt: true },
            },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        });
        const total = await tx.lead.count({ where });
        return {
          items: items.map(
            ({
              tasks,
              notes,
              movements,
              commercialStartedAt,
              pipelineParticipations,
              ...lead
            }) => {
              const participation = pipelineParticipations?.[0];
              return {
                ...lead,
                ...(pipelinePeriodsEnabled() && {
                  commercialStage: participation?.stage ?? 'UNKNOWN',
                  readOnly: month !== currentMonth,
                }),
                nextActivity: tasks[0] ?? null,
                latestNote: notes[0] ?? null,
                stageEnteredAt:
                  participation?.stageEnteredAt ??
                  movements[0]?.effectiveAt ??
                  commercialStartedAt,
              };
            },
          ),
          ...(pipelinePeriodsEnabled() && { readOnly: month !== currentMonth }),
          periodsEnabled: pipelinePeriodsEnabled(),
          total,
          page: query.page,
          pageSize: query.pageSize,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  reactivate(id: string, version: number, actor: AuthenticatedUser) {
    if (!pipelinePeriodsEnabled())
      throw new BadRequestException(
        'La reactivación todavía no está habilitada',
      );
    return this.crm.write(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { AND: [{ id }, leadScope(actor)] },
      });
      if (!lead) throw new NotFoundException('Lead no encontrado');
      if (lead.version !== version)
        throw new ConflictException('El lead cambió. Actualizá la vista.');
      if (lead.portfolioClass === 'UNCLASSIFIED')
        throw new BadRequestException(
          'Un administrador debe clasificar el lead antes de reactivarlo',
        );
      if (!lead.assignedToId)
        throw new BadRequestException(
          'Asigná un responsable antes de reactivar el lead',
        );
      const responsible = await tx.user.findFirst({
        where: {
          id: lead.assignedToId,
          isActive: true,
          deletedAt: null,
          roles: { some: { role: { name: { in: ['ADMIN', 'VENDEDOR'] } } } },
        },
        select: { id: true },
      });
      if (!responsible)
        throw new BadRequestException('El responsable no está disponible');
      const month = pipelineMonth();
      const existing = await tx.pipelineParticipation.findUnique({
        where: { leadId_month: { leadId: id, month } },
      });
      if (existing && lead.portfolioClass === 'ACTIVE')
        return {
          id,
          month,
          version: lead.version,
          managementClass: 'ACTIVE' as const,
        };
      const lastMovement = await tx.commercialMovement.findFirst({
        where: { leadId: id },
        orderBy: [{ effectiveAt: 'desc' }, { leadVersion: 'desc' }],
      });
      const enteredAt = lastMovement?.effectiveAt ?? lead.commercialStartedAt;
      const changed = await tx.lead.updateMany({
        where: { AND: [{ id, version }, leadScope(actor)] },
        data: {
          portfolioClass: 'ACTIVE',
          autoAssignmentEligible: false,
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1)
        throw new ConflictException('El lead cambió. Actualizá la vista.');
      await tx.pipelineParticipation.upsert({
        where: { leadId_month: { leadId: id, month } },
        create: {
          leadId: id,
          month,
          stage: lead.commercialStage,
          stageEnteredAt: enteredAt,
        },
        update: { stage: lead.commercialStage, stageEnteredAt: enteredAt },
      });
      await tx.leadActivity.create({
        data: {
          leadId: id,
          actorId: actor.id,
          kind: 'pipeline-reactivated',
          detail: {
            month,
            stage: lead.commercialStage,
            previousPortfolioClass: lead.portfolioClass,
            leadVersion: version + 1,
          },
        },
      });
      return {
        id,
        month,
        version: version + 1,
        managementClass: 'ACTIVE' as const,
      };
    });
  }
  move(id: string, dto: MovePipelineDto, actor: AuthenticatedUser) {
    return this.crm.write(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { AND: [{ id }, leadScope(actor)] },
      });
      if (!lead) throw new NotFoundException('Lead no encontrado');
      if (
        pipelinePeriodsEnabled() &&
        dto.month &&
        dto.month !== pipelineMonth()
      )
        throw new BadRequestException(
          'Los pipelines anteriores son de solo lectura',
        );
      if (dto.stage === 'NOT_INTERESTED' && !pipelinePeriodsEnabled())
        throw new BadRequestException(
          'La nueva etapa todavía no está habilitada',
        );
      if (
        pipelinePeriodsEnabled() &&
        !(await tx.lead.count({
          where: { AND: [{ id }, currentPipelineWhere()] },
        }))
      )
        throw new BadRequestException(
          'Reactivá el lead en el pipeline actual antes de cambiar su etapa',
        );
      if (lead.portfolioClass !== 'ACTIVE')
        throw new BadRequestException(
          'Activá el contacto antes de gestionar su pipeline',
        );
      if (lead.version !== dto.version)
        throw new ConflictException(
          'El lead cambió. Actualizá y volvé a intentar.',
        );
      if (lead.commercialStage === dto.stage)
        throw new BadRequestException('El lead ya está en esa etapa');
      if (lead.commercialStage === 'PROPOSAL') {
        assertAdmin(actor);
        if (!dto.reason?.trim())
          throw new BadRequestException('Indicá el motivo de la corrección');
      }
      // The existing database requires a reason when leaving the retained CLOSED
      // code. Keep that constraint and audit recovery without a data migration.
      const reason =
        dto.reason?.trim() ||
        (lead.commercialStage === 'CLOSED'
          ? 'Recuperación de lead desde No califica'
          : undefined);
      const effectiveAt = new Date(); // after acquiring the shared ownership/assignment lock
      const result = await tx.lead.updateMany({
        where: { AND: [{ id, version: dto.version }, leadScope(actor)] },
        data: { commercialStage: dto.stage, version: { increment: 1 } },
      });
      if (result.count !== 1)
        throw new ConflictException('El lead cambió. Actualizá la vista.');
      const movement = await tx.commercialMovement.create({
        data: {
          leadId: id,
          from: lead.commercialStage,
          to: dto.stage,
          effectiveAt,
          responsibleId: lead.assignedToId,
          sourceId: lead.sourceId,
          actorId: actor.id,
          reason,
          leadVersion: dto.version + 1,
        },
      });
      await tx.leadActivity.create({
        data: {
          leadId: id,
          actorId: actor.id,
          kind: 'commercial-stage',
          createdAt: effectiveAt,
          detail: {
            movementId: movement.id,
            from: lead.commercialStage,
            to: dto.stage,
            responsibleId: lead.assignedToId,
            sourceId: lead.sourceId,
            effectiveAt: effectiveAt.toISOString(),
            reason: reason ?? null,
          },
        },
      });
      return { id, commercialStage: dto.stage, version: dto.version + 1 };
    });
  }
}
