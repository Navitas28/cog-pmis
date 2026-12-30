// Railway Infrastructure as Code for cog-pmis: four services from one repository (ADR 0030,
// docs/plans/docker-deployment.md, section 7). Preview with `railway config plan`, apply with `railway config apply`.
// Option names follow https://docs.railway.com/infrastructure-as-code/reference; the `deploy` fields use the names of
// https://docs.railway.com/config-as-code/reference. Settings this file cannot hold (memory limits, the pre-deploy
// timeout, the generated Railway domain, secret values) are in the deploy runbook (docker-deployment.md, section 13).
// The file owns every variable on both services: one set only in the dashboard is deleted by the next apply unless
// it is declared here, if need be as preserve().
import { defineRailway, github, preserve, project, service } from "railway/iac";

const REPO = "Navitas28/cog-pmis";
// Railway's only Asia-Pacific region; keep the database and the bucket close to it (docker-deployment.md, section 7).
const REGION = "asia-southeast1-eqsg3a";

export default defineRailway(() => {
  // MPXJ in Java (ADR 0025): private network only. No domain is declared and none may be generated for it.
  const converter = service("schedule-converter", {
    // The root directory limits what Railway pulls and builds to the converter's own folder.
    source: github(REPO, { branch: "main", rootDirectory: "services/schedule-converter" }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "Dockerfile",
      // Watch patterns start at the repository root even with a root directory; nothing outside the folder rebuilds it.
      watchPatterns: ["/services/schedule-converter/**"],
    },
    healthcheck: "/health",
    healthcheckTimeout: 60,
    replicas: { [REGION]: 1 },
    deploy: {
      // A hostile file makes the JVM exit with an error (ExitOnOutOfMemoryError), which this policy restarts.
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    env: {
      // Fixed rather than injected, so the healthcheck and SCHEDULE_CONVERTER_URL agree on it.
      PORT: "9095",
      // Listen on IPv6 too: private names resolve to IPv6 only in environments created before 2025-10-16.
      HOST: "::",
    },
  });

  // DWG and DXF to the drawing document (ADR 0037): private network only, like the schedule converter. It is built from
  // the repo root, because it bundles packages/shared; its watch patterns name what it reads.
  const cad = service("cad-converter", {
    source: github(REPO, { branch: "main" }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "services/cad-converter/Dockerfile",
      watchPatterns: ["/services/cad-converter/**", "/packages/shared/**", "/package.json", "/package-lock.json"],
    },
    healthcheck: "/health",
    healthcheckTimeout: 60,
    replicas: { [REGION]: 1 },
    deploy: {
      // A hostile drawing stops its own thread; one that stops the process is restarted by this policy.
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    env: {
      PORT: "9096",
      // The memory a derivation may use, below the service's limit set in the dashboard (runbook, section 13: 2 GB).
      MAX_HEAP_MB: "1536",
      MAX_RSS_MB: "1792",
      MAX_CONCURRENT: "1",
    },
  });

  // The BoQ tables of PDFs, scans and photos (ADR 0048; give it 2 GB, as in docker-compose.yml): private network only, like the other converters.
  const pdf = service("pdf-converter", {
    source: github(REPO, { branch: "main", rootDirectory: "services/pdf-converter" }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile", watchPatterns: ["/services/pdf-converter/**"] },
    healthcheck: "/health",
    healthcheckTimeout: 60,
    replicas: { [REGION]: 1 },
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 10 },
    env: { PORT: "9097", HOST: "::" },
  });

  // API, built web app and pg-boss workers in one Node process (ADR 0030).
  const app = service("app", {
    source: github(REPO, { branch: "main" }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "Dockerfile",
      // Everything the repo-root Dockerfile copies; a converter-only or docs-only change does not rebuild the app.
      watchPatterns: [
        "/apps/**",
        "/packages/**",
        "/package.json",
        "/package-lock.json",
        "/Dockerfile",
        "/.dockerignore",
        "/docs/guides/**",
      ],
    },
    // Migrations and the pg-boss schema, once per deploy before the new code takes traffic; a failure stops the deploy.
    preDeploy: "node apps/api/dist/src/db/migrate.js",
    healthcheck: "/api/v1/health",
    healthcheckTimeout: 120,
    replicas: { [REGION]: 1 },
    deploy: {
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    env: {
      // SIGTERM to SIGKILL gap for the old deployment (Railway's default is 0): pg-boss needs its 8 s graceful stop.
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "20",
      // One proxy hop, Railway's edge, so req.ip is the client for the login limits (ADR 0016); verified after deploy.
      TRUST_PROXY: "1",
      // The generated Railway domain; set the customer domain here as a literal once it is attached.
      APP_URL: "https://${{RAILWAY_PUBLIC_DOMAIN}}",
      // Renders ${{schedule-converter.RAILWAY_PRIVATE_DOMAIN}} and ${{schedule-converter.PORT}}: the private network.
      SCHEDULE_CONVERTER_URL: `http://${converter.env.RAILWAY_PRIVATE_DOMAIN}:${converter.env.PORT}`,
      PDF_CONVERTER_URL: `http://${pdf.env.RAILWAY_PRIVATE_DOMAIN}:${pdf.env.PORT}`,
      CAD_CONVERTER_URL: `http://${cad.env.RAILWAY_PRIVATE_DOMAIN}:${cad.env.PORT}`,
      // Generated once per environment and kept on later applies; changing it signs everybody out.
      SESSION_SECRET: { generator: "${{secret(64)}}", isSealed: true },
      // Set by hand in the dashboard: secrets are sealed there and never in git (runbook, section 13).
      DATABASE_URL: preserve(),
      DIRECT_DATABASE_URL: preserve(),
      // 32 random bytes in base64 (`openssl rand -base64 32`); Railway's secret() generator cannot produce that shape.
      JOBS_ENCRYPTION_KEY: preserve(),
      S3_ENDPOINT: preserve(),
      S3_REGION: preserve(),
      S3_BUCKET: preserve(),
      S3_ACCESS_KEY_ID: preserve(),
      S3_SECRET_ACCESS_KEY: preserve(),
      // The GSTIN lookup of the party import (ADR 0035): the RapidAPI key is a secret set in the dashboard; the host and the timeout are optional.
      GST_LOOKUP_API_KEY: preserve(),
      GST_LOOKUP_API_HOST: preserve(),
      GST_LOOKUP_TIMEOUT_MS: preserve(),
      // Cortex Analyst (ADR 0044): the Gemini key is a secret set in the dashboard; without it only the known questions are answered. The rest is optional.
      GEMINI_API_KEY: preserve(),
      ASSISTANT_DAILY_TOKEN_BUDGET: preserve(),
      // No SMTP account yet: every email job fails and shows as failed, never silently dropped (ADR 0020). With an
      // account, set "smtp" and add SMTP_URL and EMAIL_FROM as preserve(); the API refuses to start with "smtp" alone.
      EMAIL_PROVIDER: "none",
      // One-time sign-in codes go by SMS through the MSG91 Flow API (ADR 0016). The template holds the DLT-approved
      // text with ##otp##; its id and the sender id are public, the auth key is a secret set in the dashboard.
      SMS_PROVIDER: "msg91",
      MSG91_TEMPLATE_ID: "6b22770b96f5d23f8c069d32",
      MSG91_SENDER_ID: "COGNCT",
      // The template variable the code fills; "otp" is also the default.
      MSG91_OTP_VARIABLE: "otp",
      MSG91_AUTH_KEY: preserve(),
      // Phones of the demo-marked test companies are made up and may belong to strangers, so they never get an SMS:
      // with this on, testers there still sign in with the code shown on screen (ADR 0016). Set it back to "false"
      // when testing ends.
      DEMO_LOGIN_CODES: "true",
      // A build argument of the web build only (the Dockerfile declares it with ARG); public by nature.
      VITE_MAPTILER_KEY: preserve(),
    },
  });

  return project("cog-pmis", { resources: [converter, cad, pdf, app] });
});
