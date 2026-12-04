import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { contactKeys } from './contact-keys';

export const duplicateLeadSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  status: true,
  source: { select: { name: true } },
  createdAt: true,
  version: true,
  assignedToId: true,
  assignedTo: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
} as const;

// Also used for legacy rows: callers hold the commercial write lock.
export async function backfillPhoneKeys(tx: Prisma.TransactionClient) {
  for (;;) {
    const rows = await tx.lead.findMany({
      where: { contactKeysVersion: 0 },
      take: 100,
      orderBy: { id: 'asc' },
      select: { id: true, email: true, phone: true },
    });
    for (const row of rows)
      await tx.lead.update({
        where: { id: row.id },
        data: { ...contactKeys(row.email, row.phone), contactKeysVersion: 1 },
      });
    if (rows.length < 100) return;
  }
}

export async function duplicateSnapshot(
  tx: Prisma.TransactionClient,
  phone?: string | null,
) {
  const phoneKey = contactKeys(undefined, phone).phoneKey;
  const matches = phoneKey
    ? await tx.lead.findMany({
        where: { phoneKey },
        orderBy: { id: 'asc' },
        select: { id: true, version: true, assignedToId: true },
      })
    : [];
  const reviewToken = createHash('sha256')
    .update(JSON.stringify({ phoneKey, matches }))
    .digest('hex');
  return { phoneKey, matches, reviewToken };
}
