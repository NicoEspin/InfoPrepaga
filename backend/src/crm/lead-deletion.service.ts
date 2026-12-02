import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { assertAdmin } from '../common/authorization';
import { AttachmentsService } from './attachments.service';
import { CrmService } from './crm.service';

@Injectable()
export class LeadDeletionService {
  private readonly logger = new Logger(LeadDeletionService.name);

  constructor(
    private readonly crm: CrmService,
    private readonly attachments: AttachmentsService,
  ) {}

  private async check(
    tx: Prisma.TransactionClient,
    id: string,
    version: number,
  ) {
    const lead = await tx.lead.findUnique({
      where: { id },
      select: { version: true },
    });
    if (!lead) throw new NotFoundException('Lead no encontrado');
    if (lead.version !== version)
      throw new ConflictException(
        'El lead cambió. Actualizá el perfil antes de eliminarlo.',
      );
  }

  async remove(id: string, version: number, actor: AuthenticatedUser) {
    // Enforce this even when called without the HTTP controller.
    assertAdmin(actor);
    const files = await this.crm.write(async (tx) => {
      await this.check(tx, id, version);
      return tx.leadAttachment.findMany({
        where: { leadId: id },
        select: { id: true },
      });
    });
    // Use the existing restart-safe R2 deletion flow. Never discard object keys
    // before confirming storage deletion; a failure keeps the lead retryable.
    for (const file of files) await this.attachments.remove(id, file.id, actor);

    await this.crm.write(async (tx) => {
      await this.check(tx, id, version);
      if (await tx.leadAttachment.count({ where: { leadId: id } }))
        throw new ConflictException(
          'Se agregaron adjuntos. Actualizá el perfil y reintentá eliminarlo.',
        );
      const where = { leadId: id };
      await tx.taskNote.deleteMany({ where: { task: where } });
      await tx.commercialTask.deleteMany({ where });
      await tx.leadNote.deleteMany({ where });
      await tx.leadActivity.deleteMany({ where });
      await tx.commercialMovement.deleteMany({ where });
      await tx.leadImportAppearance.deleteMany({ where });
      await tx.leadImportRow.deleteMany({ where });
      await tx.landingSubmission.deleteMany({ where });
      await tx.yCloudInboundRetry.deleteMany({ where: { event: where } });
      await tx.yCloudInboundEvent.deleteMany({ where });
      await tx.lead.delete({ where: { id } });
    });
    // Operational audit without retaining contact details after hard deletion.
    this.logger.log({ event: 'lead-deleted', leadId: id, actorId: actor.id });
    return { deleted: true as const };
  }
}
