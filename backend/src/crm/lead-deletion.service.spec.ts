import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { LeadDeletionService } from './lead-deletion.service';
import type { CrmService } from './crm.service';
import type { AttachmentsService } from './attachments.service';

describe('Permanent lead deletion', () => {
  const admin = {
    id: 'admin',
    email: 'admin@example.test',
    roles: ['ADMIN'],
    permissions: [],
  };
  function setup() {
    const tx = {
      lead: {
        findUnique: jest.fn().mockResolvedValue({ version: 3 }),
        delete: jest.fn(),
      },
      leadAttachment: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      taskNote: { deleteMany: jest.fn() },
      commercialTask: { deleteMany: jest.fn() },
      leadNote: { deleteMany: jest.fn() },
      leadActivity: { deleteMany: jest.fn() },
      commercialMovement: { deleteMany: jest.fn() },
      leadImportAppearance: { deleteMany: jest.fn() },
      leadImportRow: { deleteMany: jest.fn() },
      landingSubmission: { deleteMany: jest.fn() },
      yCloudInboundRetry: { deleteMany: jest.fn() },
      yCloudInboundEvent: { deleteMany: jest.fn() },
    };
    const write = jest.fn(
      (run: (client: Prisma.TransactionClient) => unknown) =>
        Promise.resolve(run(tx as unknown as Prisma.TransactionClient)),
    );
    const attachments = {
      remove: jest.fn().mockResolvedValue({ deleted: true }),
    };
    const service = new LeadDeletionService(
      { write } as unknown as CrmService,
      attachments as unknown as AttachmentsService,
    );
    return { service, tx, write, attachments };
  }

  it('rejects vendors before accessing any lead, including their assigned leads', async () => {
    const { service, write } = setup();
    await expect(
      service.remove('lead', 3, { ...admin, roles: ['VENDEDOR'] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(write).not.toHaveBeenCalled();
  });

  it('rejects missing leads and outdated confirmations before deleting files', async () => {
    const { service, tx, attachments } = setup();
    await expect(service.remove('lead', 2, admin)).rejects.toBeInstanceOf(
      ConflictException,
    );
    tx.lead.findUnique.mockResolvedValue(null);
    await expect(service.remove('missing', 3, admin)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(attachments.remove).not.toHaveBeenCalled();
    expect(tx.lead.delete).not.toHaveBeenCalled();
  });

  it('deletes storage first and all restricted child relations before the lead', async () => {
    const { service, tx, attachments } = setup();
    tx.leadAttachment.findMany.mockResolvedValue([{ id: 'file' }]);
    await expect(service.remove('lead', 3, admin)).resolves.toEqual({
      deleted: true,
    });
    expect(attachments.remove).toHaveBeenCalledWith('lead', 'file', admin);
    expect(tx.taskNote.deleteMany).toHaveBeenCalledWith({
      where: { task: { leadId: 'lead' } },
    });
    expect(tx.yCloudInboundRetry.deleteMany).toHaveBeenCalledWith({
      where: { event: { leadId: 'lead' } },
    });
    for (const model of [
      tx.commercialTask,
      tx.leadNote,
      tx.leadActivity,
      tx.commercialMovement,
      tx.leadImportAppearance,
      tx.leadImportRow,
      tx.landingSubmission,
      tx.yCloudInboundEvent,
    ]) {
      expect(model.deleteMany).toHaveBeenCalledWith({
        where: { leadId: 'lead' },
      });
      expect(model.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        tx.lead.delete.mock.invocationCallOrder[0],
      );
    }
    expect(tx.lead.delete).toHaveBeenCalledWith({ where: { id: 'lead' } });
  });

  it('retains the lead and database children when storage deletion fails', async () => {
    const { service, tx, attachments } = setup();
    tx.leadAttachment.findMany.mockResolvedValue([{ id: 'file' }]);
    attachments.remove.mockRejectedValue(new Error('storage unavailable'));
    await expect(service.remove('lead', 3, admin)).rejects.toThrow(
      'storage unavailable',
    );
    expect(tx.commercialTask.deleteMany).not.toHaveBeenCalled();
    expect(tx.lead.delete).not.toHaveBeenCalled();
  });

  it('rechecks the version and attachments under the CRM write lock', async () => {
    const { service, tx } = setup();
    tx.lead.findUnique
      .mockResolvedValueOnce({ version: 3 })
      .mockResolvedValueOnce({ version: 4 });
    await expect(service.remove('lead', 3, admin)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.lead.delete).not.toHaveBeenCalled();
    tx.lead.findUnique.mockResolvedValue({ version: 3 });
    tx.leadAttachment.count.mockResolvedValue(1);
    await expect(service.remove('lead', 3, admin)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.lead.delete).not.toHaveBeenCalled();
  });
});
