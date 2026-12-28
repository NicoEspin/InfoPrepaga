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
async function run() {
  const result = await db.$transaction(
    async (tx) => {
      if (apply)
        await tx.$queryRaw`SELECT id FROM assignment_state WHERE id = 1 FOR UPDATE`;
      const rows = await tx.lead.findMany({
        where: { id: { gt: after }, portfolioClass: 'ACTIVE' },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: limit,
      });
      if (apply)
        for (const row of rows)
          await tx.$queryRaw`SELECT pipeline_seed_participation(${row.id})::text`;
      const missing =
        await tx.$queryRaw`SELECT count(*)::int AS count FROM leads l WHERE l."portfolioClass" = 'ACTIVE' AND (CASE WHEN l."intakeMode" = 'HISTORICAL' THEN to_char(l."originDate", 'YYYY-MM') ELSE to_char((l."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM') END) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pipeline_participations p WHERE p."leadId" = l.id)`;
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
      if (finalize) {
        if (
          !apply ||
          missing[0].count ||
          (!args.includes('--acknowledge-incomplete-history') &&
            (unknown || undated))
        )
          throw new Error(
            'Cannot finalize: initialize missing periods and review/acknowledge incomplete history first',
          );
        await tx.pipelinePeriodState.update({
          where: { id: 1 },
          data: { ready: true },
        });
      }
      return {
        dryRun: !apply,
        scanned: rows.length,
        nextCursor: rows.at(-1)?.id ?? null,
        remainingMissing: missing[0].count,
        unknownStages: unknown,
        undatedLeads: undated,
        finalized: finalize,
      };
    },
    { timeout: 30000 },
  );
  console.log(JSON.stringify(result));
}
run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
