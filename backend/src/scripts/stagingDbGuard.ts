export function assertStagingDatabaseUrl(connectionString: string) {
  const PRODUCTION_SUPABASE_REF = 'wvuspjdlkbfjxaykqzyc';
  const STAGING_SUPABASE_REF = 'arroifocpupferhnntze';
  const raw = String(connectionString || '').trim();
  if (!raw) {
    throw new Error('DATABASE_URL is required');
  }
  if (/cloudsql|anagha-pg|\/anagha(\?|$)/i.test(raw) && !/supabase/i.test(raw)) {
    throw new Error('Refusing staging DATABASE_URL that points at production Cloud SQL');
  }
  if (raw.toLowerCase().includes(PRODUCTION_SUPABASE_REF)) {
    throw new Error('Refusing staging DATABASE_URL that points at the production Supabase project');
  }
  if (!raw.toLowerCase().includes(STAGING_SUPABASE_REF)) {
    throw new Error('Staging DATABASE_URL must use the anagha develop Supabase project');
  }

  let host = '';
  let port = '';
  try {
    const normalized = raw.replace(/^postgresql:/i, 'http:').replace(/^postgres:/i, 'http:');
    const url = new URL(normalized);
    host = url.hostname;
    port = url.port;
  } catch {
    throw new Error('Staging DATABASE_URL could not be parsed');
  }

  if (!/\.pooler\.supabase\.com$/i.test(host)) {
    throw new Error('Staging DATABASE_URL must use the Supabase Session pooler host (*.pooler.supabase.com)');
  }
  if (port && port !== '5432') {
    throw new Error('Staging DATABASE_URL must use the Session pooler on port 5432');
  }
}
