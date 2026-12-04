# Daily Portfolio Snapshot Cron Setup

This guide configures the automated End-of-Day (EOD) snapshot pipeline using **Google Cloud Scheduler**, **Cloud Run**, and **Firebase Admin SDK** (`firebase-admin`).

- **GCP Project:** `gen-lang-client-0610398133` (`167678375363`)
- **Region:** `us-west1`
- **Cloud Run Service:** `stockpulse-tracker`
- **Cloud Run Runtime Service Account:** `167678375363-compute@developer.gserviceaccount.com`
- **Firestore Database ID:** `ai-studio-630047b0-135f-480a-878f-3787b6bd1915` (defined in `firebase-applet-config.json`)

---

## 1. Grant Firestore Access to Cloud Run

The Express server uses Application Default Credentials (ADC) via `firebase-admin` to read user holdings/settings and write `users/{uid}/snapshots/{YYYY-MM-DD}`. Grant `roles/datastore.user` to the Cloud Run runtime service account:

```bash
gcloud projects add-iam-policy-binding gen-lang-client-0610398133 \
  --member="serviceAccount:167678375363-compute@developer.gserviceaccount.com" \
  --role="roles/datastore.user"
```

---

## 2. Generate `CRON_SECRET` & Set on Cloud Run

Generate a random bearer token and attach it to the `stockpulse-tracker` Cloud Run service using `--update-env-vars` (preserving existing environment variables such as `GEMINI_API_KEY`):

```bash
CRON_SECRET=$(openssl rand -hex 32)
echo "CRON_SECRET=$CRON_SECRET"

gcloud run services update stockpulse-tracker \
  --region=us-west1 \
  --project=gen-lang-client-0610398133 \
  --update-env-vars="CRON_SECRET=$CRON_SECRET"
```

Keep `$CRON_SECRET` in your shell for Step 3.

---

## 3. Create the Cloud Scheduler Job

Enable the Cloud Scheduler API (if not already enabled), fetch the Cloud Run service URL, and create the `daily-portfolio-snapshot` HTTP job running every weekday at **4:30 PM `America/New_York`** (`30 16 * * 1-5`):

```bash
gcloud services enable cloudscheduler.googleapis.com \
  --project=gen-lang-client-0610398133

SERVICE_URL=$(gcloud run services describe stockpulse-tracker \
  --region=us-west1 \
  --project=gen-lang-client-0610398133 \
  --format="value(status.url)")

gcloud scheduler jobs create http daily-portfolio-snapshot \
  --location=us-west1 \
  --project=gen-lang-client-0610398133 \
  --schedule="30 16 * * 1-5" \
  --time-zone="America/New_York" \
  --uri="$SERVICE_URL/api/cron/snapshot" \
  --http-method=POST \
  --headers="Authorization=Bearer $CRON_SECRET,Content-Type=application/json" \
  --message-body="{}" \
  --attempt-deadline=180s
```

> **Note on US market holidays:** Cloud Scheduler fires Monday–Friday, and `/api/cron/snapshot` checks `SPY`'s `regularMarketTime` in `America/New_York`. On market holidays it skips the run cleanly (`{ "skipped": true, "reason": "market_closed" }`).

To test the scheduled job immediately from GCP:

```bash
gcloud scheduler jobs run daily-portfolio-snapshot \
  --location=us-west1 \
  --project=gen-lang-client-0610398133
```

### Job #2: Daily Filing-Aware Fundamentals Refresh (`daily-fundamentals-refresh`)

Create a second Cloud Scheduler HTTP job (Job #2 of GCP's 3 free jobs) running every weekday at **6:00 PM `America/New_York`** (`0 18 * * 1-5`) against `POST /api/cron/fundamentals` using the same `CRON_SECRET` already configured on Cloud Run.

If you're running this in a fresh terminal (where `$SERVICE_URL` and `$CRON_SECRET` aren't still exported from Steps 2–3), load both directly from Cloud Run first:

```bash
SERVICE_URL=$(gcloud run services describe stockpulse-tracker \
  --region=us-west1 \
  --project=gen-lang-client-0610398133 \
  --format="value(status.url)")

CRON_SECRET=$(gcloud run services describe stockpulse-tracker \
  --region=us-west1 \
  --project=gen-lang-client-0610398133 \
  --format="value(spec.template.spec.containers[0].env[name=CRON_SECRET].value)")

gcloud scheduler jobs create http daily-fundamentals-refresh \
  --location=us-west1 \
  --project=gen-lang-client-0610398133 \
  --schedule="0 18 * * 1-5" \
  --time-zone="America/New_York" \
  --uri="$SERVICE_URL/api/cron/fundamentals" \
  --http-method=POST \
  --headers="Authorization=Bearer $CRON_SECRET,Content-Type=application/json" \
  --message-body="{}" \
  --attempt-deadline=300s
```

> **How it avoids unnecessary downloads:** `/api/cron/fundamentals` collects the union of all user holdings (excluding `CASH`) and all previously researched tickers in `fundamentals/`. For SEC EDGAR tickers, it checks the lightweight `submissions/CIK##########.json` endpoint and skips re-downloading `companyfacts` unless a newer `10-K`/`10-Q`/`20-F` filing date has been published. Non-EDGAR (FMP/Yahoo) docs refresh only when older than 7 days.

Optional Cloud Run environment variables for the fundamentals pipeline:

```bash
gcloud run services update stockpulse-tracker \
  --region=us-west1 \
  --project=gen-lang-client-0610398133 \
  --update-env-vars="SEC_USER_AGENT=StockPulseTracker/1.0 (you@example.com),FMP_API_KEY=your-optional-fmp-key"
```

To test the fundamentals refresh job immediately from GCP:

```bash
gcloud scheduler jobs run daily-fundamentals-refresh \
  --location=us-west1 \
  --project=gen-lang-client-0610398133
```

---

## 4. Deploy Updated `firestore.rules`

Client browsers only read `users/{uid}/snapshots/{date}` (server-written via `firebase-admin`), read/write their own `users/{uid}/valuations/{ticker}` models, and are blocked from direct access to top-level `fundamentals/{ticker}` (server-managed via `firebase-admin`). Make sure the updated `firestore.rules` file is deployed to the named Firestore database **`ai-studio-630047b0-135f-480a-878f-3787b6bd1915`**.

- **Option A — Firebase Console:** Open [Firebase Console](https://console.firebase.google.com/) → project `gen-lang-client-0610398133` → **Firestore Database** → select database `ai-studio-630047b0-135f-480a-878f-3787b6bd1915` → **Rules** → paste `firestore.rules` and click **Publish**.
- **Option B — Firebase CLI** (when configured with `firebase.json` targeting that database):

```bash
firebase deploy --only firestore:rules --project gen-lang-client-0610398133
```

---

## 5. Local Development Setup & Manual Testing

If project configuration (`FIREBASE_PROJECT_ID` or `firebase-applet-config.json`) is missing or Admin SDK initialization fails, `getAdminServices()` returns `null` so the app still boots for frontend/research work while snapshot endpoints return `503`. When project configuration is present (such as the repo's `firebase-applet-config.json`) but local GCP Application Default Credentials (ADC) are missing, the server still boots and snapshot API calls fail at runtime with HTTP `500` (credential error) when accessing Firestore. To enable Firestore Admin writes locally:

### Option A: Application Default Credentials (recommended)

```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project gen-lang-client-0610398133
```

### Option B: Service Account Key File

Download a JSON key for a principal with `roles/datastore.user` (never commit it to git) and export its path:

```bash
export GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/service-account.json"
```

Add `CRON_SECRET` to your local `.env` (see `.env.example`):

```dotenv
CRON_SECRET="your-local-dev-cron-secret"
```

### Manual `curl` Verification

Start the local server (`npm run dev`), then trigger the cron endpoint:

```bash
# Normal market-day run (skips on weekends/holidays)
curl -s -X POST http://localhost:3000/api/cron/snapshot \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{}'

# Force a run on a weekend/holiday (writes to the latest SPY trading date)
curl -s -X POST http://localhost:3000/api/cron/snapshot \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"force":true}'

# Filing-aware fundamentals refresh (pre-warms missing holdings; refreshes only newly filed EDGAR / >7d non-EDGAR)
curl -s -X POST http://localhost:3000/api/cron/fundamentals \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{}'

# Force re-fetch all tracked tickers in fundamentals/ and user holdings
curl -s -X POST http://localhost:3000/api/cron/fundamentals \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"force":true}'
```

To test on-demand single-user capture (`POST /api/snapshots/capture`), use the **Capture / Snapshot Now** button in the Performance tab (which sends the signed-in user's Firebase ID token) or pass `Authorization: Bearer <firebase-id-token>` directly.
