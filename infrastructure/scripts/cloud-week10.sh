#!/usr/bin/env bash
# Week 8–10 cloud steps for the shared GCP project, for Cloud Shell (bash).
# Run ONE step at a time from the repo root and check its output:
#
#   bash infrastructure/scripts/cloud-week10.sh check            read-only: what is deployed, which secrets exist
#   bash infrastructure/scripts/cloud-week10.sh secrets          create deepseek-api-key, hf-token (optional), smtp-password
#   bash infrastructure/scripts/cloud-week10.sh migrate          prisma migrate deploy on Cloud SQL (pgvector + AI tutor tables)
#   bash infrastructure/scripts/cloud-week10.sh deploy-api       Cloud Run api with the AI tutor key
#   bash infrastructure/scripts/cloud-week10.sh deploy-worker    Cloud Run worker with SMTP (password-reset email)
#   bash infrastructure/scripts/cloud-week10.sh scheduler        Cloud Scheduler job: AI tutor reindex, hourly
#   bash infrastructure/scripts/cloud-week10.sh cors <origin>…   allow browser uploads from these origins on both buckets
#   bash infrastructure/scripts/cloud-week10.sh loadtest [vus]   k6 quiz peak against Cloud Run (seeds, runs, verifies, cleans)
#   bash infrastructure/scripts/cloud-week10.sh memorystore      OPTIONAL, costs money: Redis cache (prints the plan first)
#
# Follows infrastructure/README.md: migrate BEFORE deploy (D7), runtime service
# accounts sa-api / sa-worker, secrets per service, values never printed.
set -euo pipefail

P="${PROJECT:-gen-lang-client-0192726533}"
R="${REGION:-asia-southeast1}"
SQL="${P}:${R}:eduline-db"
API_URL="${API_URL:-https://api-ziqtauotba-as.a.run.app}"
PROXY_PORT=5434
gcloud config set project "$P" >/dev/null 2>&1

step() { printf '\n== %s\n' "$*"; }
confirm() { read -r -p "$1 [y/N] " a; [[ "$a" == "y" || "$a" == "Y" ]] || { echo "Stopped."; exit 1; }; }
has_secret() { gcloud secrets describe "$1" >/dev/null 2>&1; }

# Cloud SQL Auth Proxy on 127.0.0.1:5434, DATABASE_URL from the secret (never printed).
start_proxy() {
  if ! command -v cloud-sql-proxy >/dev/null; then
    step "Installing cloud-sql-proxy v2.14.3 into ~/bin"
    mkdir -p ~/bin
    curl -sSfL -o ~/bin/cloud-sql-proxy \
      https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.3/cloud-sql-proxy.linux.amd64
    chmod +x ~/bin/cloud-sql-proxy
    export PATH="$HOME/bin:$PATH"
  fi
  state=$(gcloud sql instances describe eduline-db --format="value(state)")
  [[ "$state" == "RUNNABLE" ]] || { echo "eduline-db is $state. Start it: gcloud sql instances patch eduline-db --activation-policy=ALWAYS"; exit 1; }
  cloud-sql-proxy "$SQL" --port "$PROXY_PORT" >/tmp/proxy.log 2>&1 &
  PROXY_PID=$!
  trap 'kill $PROXY_PID 2>/dev/null; unset DATABASE_URL' EXIT
  sleep 3
  local url
  url=$(gcloud secrets versions access latest --secret database-url)
  # ...@localhost/eduline?host=/cloudsql/<conn>&... → ...@127.0.0.1:5434/eduline?schema=public
  export DATABASE_URL
  DATABASE_URL=$(printf '%s' "$url" | sed -E "s#@localhost/eduline\?.*#@127.0.0.1:${PROXY_PORT}/eduline?schema=public\&connection_limit=5#")
  unset url
  [[ "$DATABASE_URL" == *"127.0.0.1:${PROXY_PORT}"* ]] || { echo "database-url has an unexpected format; not continuing."; exit 1; }
}

backend_deps() { (cd backend && [[ -d node_modules ]] || npm ci --no-audit --no-fund); }

case "${1:-}" in
check)
  step "Project $P, region $R"
  gcloud run services list --region "$R" --format="table(metadata.name,status.latestReadyRevisionName,status.url)"
  gcloud sql instances describe eduline-db --format="value(state,settings.tier)"
  step "Secrets (names only)"
  gcloud secrets list --format="value(name)"
  step "Migrations in the repo (compare with: SELECT migration_name FROM _prisma_migrations)"
  ls backend/prisma/migrations | grep -v lock
  step "Scheduler jobs"
  gcloud scheduler jobs list --location "$R" --format="table(name.basename(),schedule,state)"
  step "API health"
  curl -s "$API_URL/api/v1/health"; echo
  ;;

secrets)
  # Values are read without echo and passed on stdin: they never appear in history or logs.
  add_secret() {
    local name="$1" prompt="$2" sa="$3" value
    read -r -s -p "$prompt (empty = skip): " value; echo
    [[ -z "$value" ]] && { echo "  skipped $name"; return; }
    if has_secret "$name"; then
      printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=- >/dev/null
    else
      printf '%s' "$value" | gcloud secrets create "$name" --replication-policy=automatic --data-file=- --labels app=eduline >/dev/null
    fi
    gcloud secrets add-iam-policy-binding "$name" --member "serviceAccount:${sa}@${P}.iam.gserviceaccount.com" \
      --role roles/secretmanager.secretAccessor >/dev/null
    echo "  $name saved; $sa may read it"
  }
  add_secret deepseek-api-key "DeepSeek API key (AI tutor)" sa-api
  add_secret hf-token "Hugging Face token (optional: only with Inference credits)" sa-api
  add_secret smtp-password "SMTP password or app password (password-reset email)" sa-worker
  ;;

migrate)
  confirm "Run prisma migrate deploy on Cloud SQL eduline-db (adds the vector extension and AI tutor tables)?"
  backend_deps
  start_proxy
  (cd backend && npx prisma migrate deploy)
  ;;

deploy-api)
  step "Deploying api from backend/ (migrate first: step 'migrate')"
  gcloud meta list-files-for-upload backend | grep -E '(^|/)\.env|node_modules' && { echo "Refusing: .env or node_modules would be uploaded."; exit 1; }
  secrets="DATABASE_URL=database-url:latest,JWT_ACCESS_SECRET=jwt-secret:latest,INTERNAL_API_TOKEN=internal-api-token:latest"
  has_secret deepseek-api-key && secrets+=",DEEPSEEK_API_KEY=deepseek-api-key:latest"
  has_secret hf-token && secrets+=",HF_TOKEN=hf-token:latest"
  gcloud run deploy api --source backend --region "$R" \
    --service-account "sa-api@${P}.iam.gserviceaccount.com" \
    --add-cloudsql-instances "$SQL" \
    --set-secrets "$secrets" \
    --set-env-vars "NODE_ENV=production,MAIL_TRANSPORT=outbox,CORS_ORIGINS=${CORS_ORIGINS:-http://localhost:5173},FRONTEND_URL=${FRONTEND_URL:-http://localhost:5173},PUBSUB_TOPIC=notifications,TUTOR_REINDEX_INTERVAL_MS=0,CACHE_DRIVER=${CACHE_DRIVER:-off}${REDIS_URL:+,REDIS_URL=$REDIS_URL}" \
    --min-instances "${MIN_INSTANCES:-0}" --max-instances "${MAX_INSTANCES:-3}" --concurrency 80 \
    --allow-unauthenticated --labels app=eduline \
    --build-service-account "projects/${P}/serviceAccounts/sa-build@${P}.iam.gserviceaccount.com"
  curl -s "$API_URL/api/v1/health"; echo
  ;;

deploy-worker)
  : "${SMTP_HOST:?Set SMTP_HOST (e.g. smtp.gmail.com), SMTP_USER and MAIL_FROM first}"
  TAG=$(git rev-parse --short HEAD)
  IMG="${R}-docker.pkg.dev/${P}/cloud-run-source-deploy/worker:${TAG}"
  step "Building $IMG"
  docker build -f worker/Dockerfile -t "$IMG" .
  docker push "$IMG"
  has_secret smtp-password || { echo "Create smtp-password first (step 'secrets')."; exit 1; }
  gcloud run deploy worker --image "$IMG" --region "$R" \
    --service-account "sa-worker@${P}.iam.gserviceaccount.com" \
    --add-cloudsql-instances "$SQL" \
    --set-secrets "DATABASE_URL=database-url:latest,SMTP_PASSWORD=smtp-password:latest" \
    --set-env-vars "NODE_ENV=production,SMTP_HOST=${SMTP_HOST},SMTP_PORT=${SMTP_PORT:-587},SMTP_SECURE=${SMTP_SECURE:-false},SMTP_USER=${SMTP_USER:-},MAIL_FROM=${MAIL_FROM:-EduLine <no-reply@eduline.local>}" \
    --port 8080 --timeout 60 --concurrency 5 --min-instances 0 --max-instances 1 \
    --no-allow-unauthenticated --labels app=eduline
  ;;

scheduler)
  tok=$(gcloud secrets versions access latest --secret internal-api-token)
  if gcloud scheduler jobs describe tutor-reindex --location "$R" >/dev/null 2>&1; then
    echo "tutor-reindex already exists."
  else
    gcloud scheduler jobs create http tutor-reindex --location "$R" \
      --schedule "17 * * * *" --time-zone "Asia/Ho_Chi_Minh" \
      --uri "$API_URL/api/v1/internal/jobs/tutor-reindex" --http-method POST \
      --headers "X-Internal-Token=$tok" --attempt-deadline 120s >/dev/null
    echo "tutor-reindex created (hourly at :17)."
  fi
  unset tok
  gcloud scheduler jobs run tutor-reindex --location "$R" && echo "Started one run now; check: gcloud scheduler jobs describe tutor-reindex --location $R --format='value(status)'"
  ;;

cors)
  shift
  (( $# )) || { echo "Give the browser origins, e.g. http://localhost:5173 https://eduline.example.com"; exit 1; }
  origins=$(printf '"%s",' "$@"); origins="[${origins%,}]"
  cat >/tmp/cors.json <<EOF
[{"origin": $origins, "method": ["PUT", "GET", "HEAD"],
  "responseHeader": ["Content-Type", "x-goog-if-generation-match", "x-goog-content-length-range"],
  "maxAgeSeconds": 3600}]
EOF
  for b in eduline-media eduline-submissions; do
    gcloud storage buckets update "gs://${P}-${b}" --cors-file=/tmp/cors.json 2>/dev/null \
      || gcloud storage buckets update "gs://${b}" --cors-file=/tmp/cors.json
  done
  echo "CORS set for: $*"
  ;;

loadtest)
  VUS="${2:-500}"
  echo "Load test against $API_URL with up to $VUS students (docs/capacity-and-load-test.md §4)."
  echo "Cost: Cloud Run instance time (minutes) and Cloud SQL load; nothing new is created."
  echo "Cloud SQL db-f1-micro allows few connections: api max-instances × connection_limit must stay under it."
  confirm "Seed $VUS load test students in Cloud SQL, run k6 for about 11 minutes, verify, then remove the data?"
  backend_deps
  start_proxy
  export JWT_ACCESS_SECRET
  JWT_ACCESS_SECRET=$(gcloud secrets versions access latest --secret jwt-secret)
  (cd backend && npx ts-node --transpile-only scripts/loadtest/seed.ts --students "$VUS" --allow-production)
  unset JWT_ACCESS_SECRET
  mkdir -p backend/loadtest/results
  docker run --rm -i -v "$PWD/backend/loadtest:/loadtest" -w /loadtest/k6 \
    -e BASE_URL="$API_URL/api/v1" -e PROFILE=full -e PEAK="$VUS" \
    grafana/k6:0.57.0 run --summary-export="/loadtest/results/cloud-quiz-${VUS}.json" quiz.js || true
  (cd backend && npx ts-node --transpile-only scripts/loadtest/verify.ts) || true
  confirm "Remove the load test course and students from Cloud SQL now?"
  (cd backend && npx ts-node --transpile-only scripts/loadtest/seed.ts --clean --allow-production)
  echo "Results: backend/loadtest/results/cloud-quiz-${VUS}.json. Also record Cloud Run instance count and Cloud SQL CPU/connections from the console for the same minutes."
  ;;

memorystore)
  cat <<'EOF'
OPTIONAL. Memorystore Basic 1 GB costs about 35 USD/month while it exists (root README §4),
plus the API needs a VPC route to it (Direct VPC egress: no extra service, normal egress pricing).
Locally the cache cut catalog p95 by ~45 % (docs/capacity-and-load-test.md §4); without it the
API reads from Cloud SQL (CACHE_DRIVER=off), which met every target in the local test.
Plan:
  gcloud redis instances create eduline-cache --size=1 --region=asia-southeast1 --tier=basic --redis-version=redis_7_2
  host=$(gcloud redis instances describe eduline-cache --region=asia-southeast1 --format="value(host)")
  gcloud run services update api --region=asia-southeast1 --network=default --subnet=default --vpc-egress=private-ranges-only
  CACHE_DRIVER=redis REDIS_URL=redis://$host:6379 bash infrastructure/scripts/cloud-week10.sh deploy-api
Delete after the demo: gcloud redis instances delete eduline-cache --region=asia-southeast1
EOF
  ;;

*)
  sed -n '2,15p' "$0"
  exit 1
  ;;
esac
