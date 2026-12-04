import { LandingSubmission, Prisma } from '@prisma/client';

export async function recordLandingInquiry(
  tx: Prisma.TransactionClient,
  receipt: LandingSubmission,
  leadId: string,
  actorId: string | null,
) {
  const payload = receipt.payload as Prisma.JsonObject;
  const source = await tx.leadSource.findUniqueOrThrow({
    where: { id: receipt.sourceId },
  });
  await tx.leadActivity.create({
    data: {
      leadId,
      actorId,
      kind: 'landing-inquiry',
      detail: {
        submissionId: receipt.id,
        sourceId: receipt.sourceId,
        source: source.code,
        formId: receipt.formId,
        receivedAt: receipt.receivedAt.toISOString(),
        contactName: payload.name ?? null,
        contactPhone: payload.phone ?? null,
        contactEmail: payload.email ?? null,
        consent: receipt.consent,
        privacyVersion: receipt.privacyVersion,
        needsReview: false,
        employment: payload.employment ?? null,
        age: payload.age ?? null,
        group: payload.group ?? null,
        plan: payload.plan ?? null,
        budget: payload.budget ?? null,
      },
    },
  });
}
