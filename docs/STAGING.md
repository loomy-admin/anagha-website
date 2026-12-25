# Staging environment

Staging is a separate copy of the Anagha website used to test `develop` before production. The site and API run on Cloud Run in `anagha-jewellers` / `asia-south1`. The database is a **free Supabase** Postgres project.

| Resource | Production | Staging |
| --- | --- | --- |
| Git branch | `master` | `develop` |
| Cloud Run API | `anagha-backend` | `anagha-develop-backend` |
| Cloud Run site | `anagha-frontend` | `anagha-develop-frontend` |
| Database | Supabase project `wvuspjdlkbfjxaykqzyc` | Supabase project `anagha develop` (`arroifocpupferhnntze`) |
| File storage | GCS `anagha-website-assets` | Supabase Storage bucket on `anagha develop` |
| Catalog scheduler | `anagha-catalog-sync` | `anagha-catalog-sync-staging` |
| Artifact Registry | `cloud-run-source-deploy/anagha-website` | `anagha-staging` |
| Public domains | `anaghajewellers.com`, `api.anaghajewellers.com` | Cloud Run `*.run.app` URLs until a staging hostname is added |
| ERP | production ERP | develop ERP (`gold-develop-backend`, store `test1`) |
| Razorpay | live keys | test keys (`rzp_test_…`) |

Production uses the Supabase project `wvuspjdlkbfjxaykqzyc` (`https://wvuspjdlkbfjxaykqzyc.supabase.co`, West EU / Ireland). Staging uses the free project **anagha develop** (`arroifocpupferhnntze`, `https://arroifocpupferhnntze.supabase.co`, South Asia / Mumbai). Scripts refuse the production project ref, any other Supabase project, production Cloud Run services, the production bucket, and the live domains.

Do not restore a production dump onto staging unless you intend to copy customer data. The default path is an empty Supabase database, `db:migrate`, then ERP catalog sync from the develop store.

## Supabase free database

Staging already has a free project: **anagha develop** (`arroifocpupferhnntze`, Mumbai). Do not use the production project.

1. Open that project → **Connect**.
2. Copy the **Session pooler** URI, not the direct `db.arroifocpupferhnntze.supabase.co` host. Cloud Run needs the pooler because the direct host is often IPv6-only on the free plan.
3. Use port **5432**. Port `6543` is the transaction pooler and is not used for this app.
4. Save the URI in `.staging/database-url.txt` (gitignored). Example shape:

```text
postgresql://postgres.arroifocpupferhnntze:PASSWORD@aws-1-ap-south-1.pooler.supabase.com:5432/postgres
```

The setup script adds `sslmode=require` if it is missing. Keep this file and the Cloud Run secret out of git.

Supabase free projects pause after a period of inactivity. Open the project in the dashboard to resume it before a staging test if the API cannot connect.

The staging backend keeps a small pool (`DATABASE_POOL_MAX=4`) so Cloud Run stays within free-plan connection limits.

## Supabase Storage

Staging uploads go to Supabase Storage on **anagha develop**, not to Google Cloud Storage.

The staging bucket is public and named `anagha-staging`. Its name is saved in `.staging/supabase-bucket.txt`.

1. Open **Project Settings → API Keys** on that project and copy the **secret** key into `.staging/supabase-service-role.txt`. The legacy **service_role** key also works.
2. Do not use a bucket or key from the production Supabase project.

## What staging is for

- Checkout, cancel, and refund against Razorpay **test** mode
- ERP reserve / complete / cancel against the **develop** ERP and test store
- Catalog sync, admin CMS uploads, and invoices
- Cookie login on the staging Cloud Run URL

A paid cancel on staging restocks a develop-ERP tag. It does not touch production inventory.

## One-time setup

```powershell
gcloud auth login
gcloud config set project anagha-jewellers
# save the Supabase Session pooler URI to .staging/database-url.txt
powershell -File scripts/staging/setup.ps1
powershell -File scripts/staging/deploy.ps1
```

`setup.ps1` stores the Supabase URL and service role key in Secret Manager, then creates the other secrets and the Artifact Registry repo. Staging files go to the `anagha-staging` bucket on the develop Supabase project. `deploy.ps1` builds the current working tree with Cloud Build (local Docker is not required), deploys only `anagha-develop-backend` and `anagha-develop-frontend`, migrates the Supabase database, rotates the seeded admin password, and creates the staging catalog scheduler.

Generated staging files stay in `.staging/` and are gitignored:

- `.staging/database-url.txt`
- `.staging/admin-password.txt`
- `.staging/catalog-sync-secret.txt`
- `.staging/supabase-bucket.txt`
- `.staging/supabase-service-role.txt`

The migrate script seeds `admin@anagha.com` with `admin123`, then staging immediately replaces that password. Use the value in `.staging/admin-password.txt`.

## After the first deploy

1. Open the staging site URL printed by `deploy.ps1`.
2. Confirm `GET <staging-api>/health` returns `{"ok":true,"service":"anagha-backend"}`.
3. In Google Cloud OAuth, add the staging site origin.
4. In Razorpay **test** mode, add webhook `https://<staging-backend>/api/checkout/razorpay/webhook` with events `payment.captured`, `order.paid`, `refund.created`, `refund.processed`, and `refund.failed`. Put that webhook secret on `anagha-develop-backend` as `RAZORPAY_WEBHOOK_SECRET`.
5. Optional: add Cloudflare hosts such as `staging.anaghajewellers.com` and `api-staging.anaghajewellers.com`. Do not change the production Worker routes for `anaghajewellers.com`, `www`, or `api`.

## GitHub Actions

Production continues to deploy from `master` with [`.github/workflows/deploy-gcp.yml`](../.github/workflows/deploy-gcp.yml).

Staging deploys from `develop` with [`.github/workflows/deploy-gcp-staging.yml`](../.github/workflows/deploy-gcp-staging.yml). After the first manual deploy, set repository variables:

| Name | Value |
| --- | --- |
| `STAGING_BACKEND_URL` | staging backend Cloud Run URL |
| `STAGING_NEXT_PUBLIC_BASE_URL` | staging frontend Cloud Run URL |

`BACKEND_URL` and `NEXT_PUBLIC_BASE_URL` stay pointed at production. Next.js bakes `BACKEND_URL` at image build time, so the staging frontend image must be built with the staging API URL.

The staging workflow updates the Cloud Run image only. Runtime secrets, including the Supabase `DATABASE_URL`, stay on `anagha-develop-backend`. Staging Cloud Run is not attached to Cloud SQL.

## Safety checks

- Staging `DATABASE_URL` must be the Session pooler URI for project `arroifocpupferhnntze`.
- Never point staging at the production Supabase project or Cloud SQL database `anagha`.
- Never deploy staging images to `anagha-backend` or `anagha-frontend`.
- Staging file uploads use the Supabase Storage bucket on `anagha develop`, not GCS.
- Never point staging at the production GCS bucket `anagha-website-assets`.
- Never point staging `ERP_API_URL` at production ERP.
- Never use Razorpay live keys on staging.
- `scripts/staging/*.ps1` abort if a production name or a non-Supabase database URL is used.
