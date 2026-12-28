// Prints only row counts and fingerprints. Never emits business records or credentials.
const { PrismaClient } = require('@prisma/client');
const args = process.argv.slice(2);
if (!process.env.DATABASE_URL)
  throw new Error('DATABASE_URL must be supplied explicitly');
const url = new URL(process.env.DATABASE_URL);
if (process.env.DEPLOY_VERIFY_DATABASE) {
  if (!/^ip_restore_[0-9_]+$/.test(process.env.DEPLOY_VERIFY_DATABASE))
    throw new Error('Invalid disposable restore database');
  url.pathname = '/' + process.env.DEPLOY_VERIFY_DATABASE;
}
const db = new PrismaClient({ datasources: { db: { url: url.href } } });
const quote = (value) => '"' + value.replaceAll('"', '""') + '"';
async function run() {
  const inventory = await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
      const schema = url.searchParams.get('schema') ?? 'public';
      const tables =
        await tx.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = ${schema} ORDER BY tablename`;
      const result = Object.create(null);
      for (const { tablename } of tables) {
        const [row] = await tx.$queryRawUnsafe(
          `SELECT count(*)::text AS rows, md5(COALESCE(string_agg(md5(to_jsonb(t)::text), '' ORDER BY md5(to_jsonb(t)::text)), '')) AS fingerprint FROM ${quote(schema)}.${quote(tablename)} t`,
        );
        result[tablename] = row;
      }
      return { version: 1, tables: result };
    },
    { isolationLevel: 'RepeatableRead', timeout: 120000 },
  );
  const compare = args.find((arg) => arg.startsWith('--compare='));
  if (compare) {
    const baseline = JSON.parse(compare.slice('--compare='.length));
    if (
      baseline.version !== 1 ||
      !baseline.tables ||
      !Object.keys(baseline.tables).length
    )
      throw new Error('Invalid inventory baseline');
    const migration = args.includes('--allow-migrations');
    for (const [name, before] of Object.entries(baseline.tables)) {
      if (
        migration &&
        [
          '_prisma_migrations',
          'pipeline_participations',
          'pipeline_period_state',
        ].includes(name)
      )
        continue;
      const after = inventory.tables[name];
      if (
        !after ||
        before.rows !== after.rows ||
        before.fingerprint !== after.fingerprint
      )
        throw new Error('Data reconciliation failed for table ' + name);
    }
    if (
      !migration &&
      Object.keys(baseline.tables).length !==
        Object.keys(inventory.tables).length
    )
      throw new Error('Restored table set differs from source');
    console.log(
      JSON.stringify({
        verified: true,
        tables: Object.keys(baseline.tables).length,
      }),
    );
  } else console.log(JSON.stringify(inventory));
}
run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
