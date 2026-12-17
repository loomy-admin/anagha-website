import fs from 'node:fs';
import path from 'node:path';
import { Storage } from '@google-cloud/storage';
import { publicUploadPath, UPLOADS_DIR } from './upload.js';

function trimSlash(url: string) {
  return url.replace(/\/+$/, '');
}

export function gcsBucketName() {
  return String(process.env.GCS_BUCKET || '').trim();
}

export function gcsConfigured() {
  return Boolean(gcsBucketName());
}

function supabaseUrl() {
  return trimSlash(String(process.env.SUPABASE_URL || '').trim());
}

function supabaseServiceRoleKey() {
  return String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

export function supabaseStorageBucket() {
  return String(process.env.SUPABASE_STORAGE_BUCKET || '').trim();
}

export function supabaseStorageConfigured() {
  return Boolean(supabaseUrl() && supabaseServiceRoleKey() && supabaseStorageBucket());
}

export function publicAssetBase() {
  if (supabaseStorageConfigured()) {
    return `${supabaseUrl()}/storage/v1/object/public/${supabaseStorageBucket()}`;
  }
  const explicit = String(process.env.GCS_PUBLIC_BASE_URL || '').trim();
  if (explicit) return trimSlash(explicit);
  const bucket = gcsBucketName();
  if (bucket) return `https://storage.googleapis.com/${bucket}`;
  return '';
}

function gcsClient() {
  const json = String(process.env.GCS_SERVICE_ACCOUNT_JSON || '').trim();
  if (json) {
    const credentials = JSON.parse(json) as { project_id?: string };
    return new Storage({
      credentials,
      projectId: String(process.env.GCS_PROJECT_ID || credentials.project_id || '').trim() || undefined,
    });
  }
  const email = String(process.env.GCS_CLIENT_EMAIL || '').trim();
  const key = String(process.env.GCS_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  if (email && key) {
    return new Storage({
      projectId: String(process.env.GCS_PROJECT_ID || '').trim() || undefined,
      credentials: { client_email: email, private_key: key },
    });
  }
  return new Storage({
    projectId: String(process.env.GCS_PROJECT_ID || '').trim() || undefined,
  });
}

async function putSupabaseObject(rel: string, buffer: Buffer, contentType: string) {
  const base = supabaseUrl();
  const bucket = supabaseStorageBucket();
  const key = supabaseServiceRoleKey();
  if (/wvuspjdlkbfjxaykqzyc/i.test(base)) {
    throw new Error('Refusing to upload staging files to the production Supabase project');
  }
  if (!/arroifocpupferhnntze/i.test(base)) {
    throw new Error('Supabase storage uploads must use the anagha develop project');
  }
  const encodedPath = rel.split('/').map(encodeURIComponent).join('/');
  const headers: Record<string, string> = {
    apikey: key,
    'Content-Type': contentType,
    'x-upsert': 'true',
    'cache-control': 'public, max-age=31536000, immutable',
  };
  // New secret keys are not JWTs. Legacy service_role keys still need a Bearer token.
  if (!key.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  const response = await fetch(`${base}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: 'POST',
    headers,
    body: new Uint8Array(buffer),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Supabase storage upload failed (${response.status})${detail ? `: ${detail}` : ''}`);
  }
  return `${publicAssetBase()}/${encodedPath}`;
}

/** Store a public CMS file (banners, tiles). Staging uses Supabase Storage; production uses GCS; local/dev can use /uploads. */
export async function putPublicObject(relPath: string, buffer: Buffer, contentType = 'image/jpeg') {
  const rel = relPath.replace(/^\/+/, '').replace(/\\/g, '/');
  const stagingDb = /arroifocpupferhnntze/i.test(String(process.env.DATABASE_URL || ''));
  if (stagingDb && gcsConfigured()) {
    throw new Error('Staging uploads must use Supabase Storage, not GCS');
  }
  if (supabaseStorageConfigured()) {
    return putSupabaseObject(rel, buffer, contentType);
  }
  if (stagingDb) {
    throw new Error('Staging uploads require SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET');
  }
  if (gcsConfigured()) {
    const bucketName = gcsBucketName();
    const file = gcsClient().bucket(bucketName).file(rel);
    await file.save(buffer, {
      resumable: false,
      contentType,
      metadata: { cacheControl: 'public, max-age=31536000, immutable' },
    });
    if (process.env.GCS_MAKE_PUBLIC === 'true') {
      await file.makePublic().catch(() => undefined);
    }
    return `${publicAssetBase()}/${rel}`;
  }

  const full = path.join(UPLOADS_DIR, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buffer);
  return publicUploadPath(rel);
}

export async function storeCmsUpload(file: Express.Multer.File, objectName: string) {
  const origExt = path.extname(file.originalname || '') || path.extname(objectName) || '.bin';
  const ext = origExt.startsWith('.') ? origExt : `.${origExt}`;
  const filename = `${objectName.replace(/\.[^/.]+$/, '')}${ext}`.replace(/^\/+/, '');
  const buffer = file.buffer;
  if (!buffer?.length) {
    throw new Error('Empty upload');
  }
  const url = await putPublicObject(filename, buffer, file.mimetype || 'application/octet-stream');
  return { filename, url };
}
