import { assertStagingDatabaseUrl } from './stagingDbGuard.js';

try {
  assertStagingDatabaseUrl(String(process.env.DATABASE_URL || ''));
  console.log('Staging Supabase database guard passed.');
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
