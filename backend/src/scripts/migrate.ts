import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool, sql } from '../db/index.js';

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
  }

  await sql`
    CREATE TABLE IF NOT EXISTS site_content (
      key TEXT PRIMARY KEY,
      data JSONB DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  // Allow null CMS values (e.g. standaloneBanner)
  await sql`ALTER TABLE site_content ALTER COLUMN data DROP NOT NULL`;

  await sql`
    CREATE TABLE IF NOT EXISTS jewellery_categories (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      image TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS products (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      category TEXT NOT NULL,
      subcategory TEXT,
      name TEXT NOT NULL,
      price TEXT NOT NULL,
      original_price TEXT,
      image TEXT,
      description TEXT,
      offer TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`CREATE INDEX IF NOT EXISTS products_category_idx ON products (category)`;

  await sql`
    CREATE TABLE IF NOT EXISTS website_customers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      is_admin BOOLEAN NOT NULL DEFAULT FALSE,
      shipping_address JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`ALTER TABLE website_customers ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`ALTER TABLE website_customers ADD COLUMN IF NOT EXISTS shipping_address JSONB DEFAULT '{}'::jsonb`;
  await sql`ALTER TABLE website_customers ADD COLUMN IF NOT EXISTS cart JSONB DEFAULT '[]'::jsonb`;
  await sql`ALTER TABLE website_customers ADD COLUMN IF NOT EXISTS wishlist JSONB DEFAULT '[]'::jsonb`;

  await sql`CREATE INDEX IF NOT EXISTS website_customers_email_idx ON website_customers (email)`;

  const adminEmail = 'admin@anagha.com';
  const adminHash = await bcrypt.hash('admin123', 10);
  await sql`
    INSERT INTO website_customers (email, password_hash, name, mobile, is_admin)
    VALUES (${adminEmail}, ${adminHash}, ${'Anagha Admin'}, ${'9999999999'}, ${true})
    ON CONFLICT (email) DO UPDATE SET
      password_hash = EXCLUDED.password_hash,
      is_admin = TRUE,
      name = EXCLUDED.name,
      updated_at = NOW()
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS checkout_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      status TEXT NOT NULL DEFAULT 'pending',
      tag_number TEXT NOT NULL,
      inventory_id TEXT,
      amount TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      website_customer_id UUID,
      customer_name TEXT,
      customer_mobile TEXT,
      customer_email TEXT,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      erp_bill_id TEXT,
      erp_bill_number TEXT,
      payment_payload JSONB DEFAULT '{}'::jsonb,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS website_customer_id UUID`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT`;

  // Migrate legacy PhonePe columns → Razorpay (idempotent single statements)
  const legacyCols = await sql`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'checkout_sessions'
      AND column_name IN ('phonepe_merchant_txn_id', 'phonepe_txn_id')
  `;
  const legacyNames = new Set(
    (legacyCols as Array<{ column_name: string }>).map((r) => r.column_name),
  );

  if (legacyNames.has('phonepe_merchant_txn_id')) {
    await sql`
      UPDATE checkout_sessions
      SET razorpay_order_id = COALESCE(razorpay_order_id, phonepe_merchant_txn_id)
      WHERE phonepe_merchant_txn_id IS NOT NULL
    `;
    await sql`ALTER TABLE checkout_sessions DROP COLUMN phonepe_merchant_txn_id`;
  }
  if (legacyNames.has('phonepe_txn_id')) {
    await sql`
      UPDATE checkout_sessions
      SET razorpay_payment_id = COALESCE(razorpay_payment_id, phonepe_txn_id)
      WHERE phonepe_txn_id IS NOT NULL
    `;
    await sql`ALTER TABLE checkout_sessions DROP COLUMN phonepe_txn_id`;
  }

  await sql`CREATE INDEX IF NOT EXISTS checkout_sessions_status_idx ON checkout_sessions (status)`;
  await sql`CREATE INDEX IF NOT EXISTS checkout_sessions_razorpay_order_idx ON checkout_sessions (razorpay_order_id)`;
  await sql`CREATE INDEX IF NOT EXISTS checkout_sessions_customer_idx ON checkout_sessions (website_customer_id)`;

  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS shipping_address JSONB DEFAULT '{}'::jsonb`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS items_amount TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS shipping_amount TEXT DEFAULT '0'`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS shipping_method_id TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS shipping_method_name TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS shipping_eta TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS courier_name TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS tracking_number TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS tracking_url TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS out_for_delivery_at TIMESTAMPTZ`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS cancel_reason_code TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS cancel_reason_text TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS cancelled_by TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS refund_status TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS refund_amount TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS razorpay_refund_id TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS refund_idempotency_key TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS refund_error TEXT`;
  await sql`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS checkout_sessions_razorpay_refund_idx ON checkout_sessions (razorpay_refund_id) WHERE razorpay_refund_id IS NOT NULL`;

  await sql`
    CREATE TABLE IF NOT EXISTS razorpay_webhook_events (
      id TEXT PRIMARY KEY,
      event TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS cached_catalog_items (
      tag_number TEXT PRIMARY KEY,
      id TEXT,
      group_slug TEXT,
      type_slug TEXT,
      article_slug TEXT,
      metal_type TEXT,
      purity TEXT,
      display_price REAL,
      has_image BOOLEAN DEFAULT false,
      erp_created_at TIMESTAMPTZ,
      data JSONB NOT NULL,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`CREATE INDEX IF NOT EXISTS group_price_idx ON cached_catalog_items (group_slug, display_price)`;
  await sql`CREATE INDEX IF NOT EXISTS type_price_idx ON cached_catalog_items (type_slug, display_price)`;
  await sql`CREATE INDEX IF NOT EXISTS article_price_idx ON cached_catalog_items (article_slug, display_price)`;
  await sql`CREATE INDEX IF NOT EXISTS group_date_idx ON cached_catalog_items (group_slug, erp_created_at)`;
  await sql`CREATE INDEX IF NOT EXISTS type_date_idx ON cached_catalog_items (type_slug, erp_created_at)`;
  await sql`CREATE INDEX IF NOT EXISTS article_date_idx ON cached_catalog_items (article_slug, erp_created_at)`;

  await sql`ALTER TABLE cached_catalog_items ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'erp'`;
  await sql`ALTER TABLE cached_catalog_items ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'available'`;
  await sql`ALTER TABLE cached_catalog_items ADD COLUMN IF NOT EXISTS sold_at TIMESTAMPTZ`;
  await sql`CREATE INDEX IF NOT EXISTS catalog_status_idx ON cached_catalog_items (status)`;

  await sql`
    CREATE TABLE IF NOT EXISTS promotions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT,
      apply_mode TEXT NOT NULL DEFAULT 'automatic',
      offer_type TEXT NOT NULL DEFAULT 'discount',
      discount_type TEXT NOT NULL DEFAULT 'percent',
      discount_value REAL NOT NULL DEFAULT 0,
      buy_qty INTEGER,
      get_qty INTEGER,
      get_discount REAL,
      scope TEXT NOT NULL DEFAULT 'all',
      scope_values JSONB DEFAULT '[]'::jsonb,
      min_order REAL,
      max_discount REAL,
      starts_at TIMESTAMPTZ,
      ends_at TIMESTAMPTZ,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      usage_limit INTEGER,
      per_customer_limit INTEGER,
      used_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS promotions_code_idx ON promotions (code)`;
  await sql`CREATE INDEX IF NOT EXISTS promotions_kind_idx ON promotions (kind)`;
  await sql`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS offer_type TEXT NOT NULL DEFAULT 'discount'`;
  await sql`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS buy_qty INTEGER`;
  await sql`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS get_qty INTEGER`;
  await sql`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS get_discount REAL`;

  await sql`
    CREATE TABLE IF NOT EXISTS promo_redemptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      promotion_id UUID NOT NULL,
      customer_id UUID,
      session_id UUID NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS promo_redemptions_session_promo_idx ON promo_redemptions (session_id, promotion_id)`;
  await sql`CREATE INDEX IF NOT EXISTS promo_redemptions_promo_idx ON promo_redemptions (promotion_id)`;
  await sql`CREATE INDEX IF NOT EXISTS promo_redemptions_customer_idx ON promo_redemptions (customer_id)`;

  console.log('Migration complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
