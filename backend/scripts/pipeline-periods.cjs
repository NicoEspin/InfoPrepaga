/* Operator tool. Uses DATABASE_URL supplied explicitly; never loads .env. */
const { PrismaClient } = require('@prisma/client');
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const finalize = args.includes('--finalize');
const after = args.find((a) => a.startsWith('--after='))?.slice(8) ?? '';
const limit = Number(
  args.find((a) => a.startsWith('--limit='))?.slice(8) ?? 500,
);
if (
  !process.env.DATABASE_URL ||
  !Number.isInteger(limit) ||
  limit < 1 ||
  limit > 1000
) {
  throw new Error(
    'Supply DATABASE_URL explicitly and a batch limit between 1 and 1000',
  );
}
const db = new PrismaClient();
async function batch(afterCursor, finalizing) {
  return db.$transaction(
    async (tx) => {
      if (apply)
        await tx.$queryRaw`SELECT id FROM assignment_state WHERE id = 1 FOR UPDATE`;
      const rows = await tx.lead.findMany({
        where: {
          id: { gt: afterCursor },
          portfolioClass: 'ACTIVE',
          pipelineParticipations: { none: {} },
          OR: [
            { intakeMode: 'NEW' },
            { intakeMode: 'HISTORICAL', originDate: { not: null } },
          ],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: limit,
      });
      if (apply)
        for (const row of rows)
          await tx.$queryRaw`SELECT pipeline_seed_participation(${row.id})::text`;
      const [missing] =
        await tx.$queryRaw`SELECT count(*)::int AS count FROM leads l WHERE l."portfolioClass" = 'ACTIVE' AND (l."intakeMode" = 'NEW' OR l."originDate" IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM pipeline_participations p WHERE p."leadId" = l.id)`;
      const unknown = await tx.pipelineParticipation.count({
        where: { stage: null },
      });
      const undated = await tx.lead.count({
        where: {
          portfolioClass: 'ACTIVE',
          intakeMode: 'HISTORICAL',
          originDate: null,
          pipelineParticipations: { none: {} },
        },
      });
      if (finalizing) {
        if (
          !apply ||
          missing.count ||
          (!args.includes('--acknowledge-incomplete-history') &&
            (unknown || undated))
        )
          throw new Error(
            `Cannot finalize: ${missing.count} missing periods, ${unknown} unknown stages, ${undated} undated leads. Review/acknowledge incomplete history first`,
          );
        await tx.pipelinePeriodState.update({
          where: { id: 1 },
          data: { ready: true },
        });
      }
      const state = await tx.pipelinePeriodState.findUniqueOrThrow({
        where: { id: 1 },
      });
      return {
        dryRun: !apply,
        scanned: rows.length,
        nextCursor: rows.at(-1)?.id ?? null,
        remainingMissing: missing.count,
        unknownStages: unknown,
        undatedLeads: undated,
        finalized: finalizing,
        ready: state.ready,
      };
    },
    { timeout: 30000 },
  );
}
async function run() {
  if (args.includes('--all') && !apply)
    throw new Error(
      '--all requires --apply; use the default invocation for a read-only preview',
    );
  if (args.includes('--all')) {
    let cursor = after;
    let batches = 0;
    let scanned = 0;
    while (true) {
      const result = await batch(cursor, false);
      scanned += result.scanned;
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
      batches++;
    }
    const result = await batch(cursor, finalize);
    console.log(JSON.stringify({ ...result, scanned, batches }));
  } else console.log(JSON.stringify(await batch(after, finalize)));
}
run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
