import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LandingSubmission, Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { assertAdmin } from '../common/authorization';
import { leadScope } from './access';
import { CrmService } from './crm.service';
import { PageDto } from './crm.dto';
import {
  PhoneDuplicatesDto,
  ResolveDuplicateDto,
} from './duplicate-review.dto';
import {
  backfillPhoneKeys,
  duplicateLeadSelect,
  duplicateSnapshot,
} from './phone-duplicates';
import { recordLandingInquiry } from './landing-activity';

// The predicate scopes both rows and counts. No foreign match IDs/counts leave this service.
export function pendingVisibility(actor: AuthenticatedUser) {
  leadScope(actor);
  const scope = actor.roles.includes('ADMIN')
    ? Prisma.empty
    : Prisma.sql`
    AND EXISTS (SELECT 1 FROM leads l WHERE l."phoneKey" = s."phoneKey" AND l."assignedToId" = ${actor.id})
    AND NOT EXISTS (SELECT 1 FROM leads l WHERE l."phoneKey" = s."phoneKey" AND l."assignedToId" IS DISTINCT FROM ${actor.id})`;
  return Prisma.sql`s."reviewStatus" = 'PENDING'::"LandingReviewStatus" ${scope}`;
}

function inquiry(receipt: LandingSubmission & { source: { name: string } }) {
  const payload = receipt.payload as Prisma.JsonObject;
  return {
    id: receipt.id,
    version: receipt.version,
    receivedAt: receipt.receivedAt,
    landing: receipt.landing,
    source: receipt.source,
    name: typeof payload.name === 'string' ? payload.name : '',
    phone: typeof payload.phone === 'string' ? payload.phone : '',
    email: typeof payload.email === 'string' ? payload.email : null,
  };
}

@Injectable()
export class DuplicateReviewService {
  constructor(private readonly crm: CrmService) {}

  private async matches(
    tx: Prisma.TransactionClient,
    phone: string | null,
    page: PageDto,
  ) {
    const snapshot = await duplicateSnapshot(tx, phone);
    const items = snapshot.phoneKey
      ? await tx.lead.findMany({
          where: { phoneKey: snapshot.phoneKey },
          select: duplicateLeadSelect,
          orderBy: { id: 'asc' },
          skip: (page.page - 1) * page.pageSize,
          take: page.pageSize,
        })
      : [];
    return {
      items,
      total: snapshot.matches.length,
      page: page.page,
      pageSize: page.pageSize,
      reviewToken: snapshot.reviewToken,
    };
  }

  check(dto: PhoneDuplicatesDto, actor: AuthenticatedUser) {
    assertAdmin(actor);
    return this.crm.write(async (tx) => {
      await backfillPhoneKeys(tx);
      return this.matches(tx, dto.phone, dto);
    });
  }

  list(page: PageDto, actor: AuthenticatedUser) {
    const visible = pendingVisibility(actor);
    return this.crm.write(async (tx) => {
      await backfillPhoneKeys(tx);
      const [{ total }] = await tx.$queryRaw<{ total: bigint }[]>`
        SELECT count(*) AS total FROM landing_submissions s WHERE ${visible}`;
      const ids = await tx.$queryRaw<{ id: string }[]>`
        SELECT s.id FROM landing_submissions s WHERE ${visible}
        ORDER BY s."receivedAt" DESC, s.id DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`;
      const rows = await tx.landingSubmission.findMany({
        where: { id: { in: ids.map((row) => row.id) } },
        include: { source: { select: { name: true } } },
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      });
      return {
        items: rows.map(inquiry),
        total: Number(total),
        page: page.page,
        pageSize: page.pageSize,
      };
    });
  }

  private async visible(
    tx: Prisma.TransactionClient,
    id: string,
    actor: AuthenticatedUser,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM landing_submissions s WHERE s.id = ${id} AND ${pendingVisibility(actor)}`;
    if (!rows.length)
      throw new NotFoundException('Consulta no encontrada o ya resuelta');
    return tx.landingSubmission.findUniqueOrThrow({
      where: { id },
      include: { source: { select: { name: true } } },
    });
  }

  detail(id: string, page: PageDto, actor: AuthenticatedUser) {
    return this.crm.write(async (tx) => {
      await backfillPhoneKeys(tx);
      const receipt = await this.visible(tx, id, actor);
      return {
        inquiry: inquiry(receipt),
        matches: await this.matches(tx, receipt.phoneKey, page),
      };
    });
  }

  resolve(id: string, dto: ResolveDuplicateDto, actor: AuthenticatedUser) {
    return this.crm.write(async (tx) => {
      await backfillPhoneKeys(tx);
      const receipt = await this.visible(tx, id, actor);
      const snapshot = await duplicateSnapshot(tx, receipt.phoneKey);
      if (
        receipt.version !== dto.version ||
        snapshot.reviewToken !== dto.reviewToken
      )
        throw new ConflictException(
          'Las coincidencias cambiaron. Actualizá la comparación antes de decidir.',
        );
      if (dto.action !== 'MERGE' && dto.leadId)
        throw new BadRequestException(
          'Elegí un lead únicamente para sumar la consulta',
        );
      let leadId: string | null = null;
      if (dto.action === 'MERGE') {
        if (!snapshot.matches.some((match) => match.id === dto.leadId))
          throw new BadRequestException('Elegí uno de los leads coincidentes');
        leadId = dto.leadId!;
      } else if (dto.action === 'CREATE') {
        const data = inquiry(receipt);
        const lead = await this.crm.createReviewedLeadInTransaction(
          tx,
          {
            name: data.name,
            phone: data.phone,
            email: data.email ?? undefined,
            sourceId: receipt.sourceId,
          },
          actor,
        );
        leadId = lead.id;
      }
      const reviewStatus =
        dto.action === 'CREATE'
          ? 'CREATED'
          : dto.action === 'MERGE'
            ? 'MERGED'
            : 'DISCARDED';
      const resolved = await tx.landingSubmission.update({
        where: { id },
        data: {
          leadId,
          reviewStatus,
          needsReview: false,
          version: { increment: 1 },
          resolvedAt: new Date(),
          resolvedById: actor.id,
        },
      });
      if (leadId) {
        await recordLandingInquiry(tx, resolved, leadId, actor.id);
        await tx.leadActivity.create({
          data: {
            leadId,
            actorId: actor.id,
            kind: 'landing-review',
            detail: {
              submissionId: id,
              action: dto.action,
            },
          },
        });
      }
      return { id, reviewStatus, leadId, version: resolved.version };
    });
  }
}
