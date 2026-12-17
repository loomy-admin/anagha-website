import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool, sql } from '../db/index.js';
import { assertStagingDatabaseUrl } from './stagingDbGuard.js';

async function main() {
  const connectionString = String(process.env.DATABASE_URL || '').trim();
  const password = String(process.env.STAGING_ADMIN_PASSWORD || '').trim();
  if (password.length < 12) throw new Error('STAGING_ADMIN_PASSWORD must be at least 12 characters');
  assertStagingDatabaseUrl(connectionString);

  const hash = await bcrypt.hash(password, 10);
  const rows = await sql<{ email: string }>`
    UPDATE website_customers
    SET password_hash = ${hash}, is_admin = TRUE, updated_at = NOW()
    WHERE email = ${'admin@anagha.com'}
    RETURNING email
  `;
  if (!rows.length) throw new Error('Staging admin account was not found. Run db:migrate first.');
  console.log('Staging admin password updated.');
  await pool.end();
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  try {
    await pool.end();
  } catch {
    // ignore
  }
  process.exit(1);
});
