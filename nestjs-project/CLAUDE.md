# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `docker compose ps minio` shows `healthy` and `minio-init` shows `Exited (0)` (bucket `streamtube` created)
- **Video worker:** `docker compose logs video-worker` shows `Video worker consuming queue "video-processing"`

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000` (container idles until `npm run start:dev` is run; image includes `ffmpeg`/`ffprobe`)
- `video-worker` — video worker (`npm run start:worker:dev`, same image and code as the API); starts automatically and restarts unless stopped
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `redis` — Redis 7 (BullMQ broker), port `6379`
- `minio` — S3-compatible object storage (`cgr.dev/chainguard/minio`, MinIO built from the official source — `minio/minio` is no longer on Docker Hub), API `9000`, console `9001`, user `streamtube` / password `streamtube-secret`
- `minio-init` — one-shot job that creates the private bucket `streamtube`
- `mailpit` — SMTP capture, SMTP `1025`, web UI `8025`

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker:dev                 # Video worker via ts-node (what the video-worker service runs)
npm run start:worker                     # Video worker from dist/ (node dist/worker)
npm run openapi:export                   # Regenerate openapi.json

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (the script already passes --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # --runInBand is in the script
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.

## Videos — Upload and Processing (Phase 03)

Plan and decisions: `docs/phases/phase-03-videos/phase-03-videos.md`, `docs/decisions/technical-decisions-phase-03-videos.md`.

### Modules

- `src/storage/` — `StorageModule` / `StorageService`: S3 client (`@aws-sdk/client-s3`) for MinIO/S3 — multipart (`createMultipartUpload`, `presignUploadParts`, `listParts`, `completeMultipartUpload`, `abortMultipartUpload`), `headObject`, `putObject`, `presignGetObject`. Two clients: internal (`S3_ENDPOINT`) for server calls, public (`S3_PUBLIC_ENDPOINT`) only to sign client URLs.
- `src/videos/` — `VideosModule`: `Video` entity (table `videos`, many-to-one `Channel`), `VideosService` (draft pre-registration, resume/complete upload, enqueue, read/stream/download URLs, status transitions), `VideosController`, exceptions in `exceptions/video.exceptions.ts`, constants in `videos.constants.ts`.
- `src/video-processing/` — `VideoProcessingModule`: `FfmpegService` (spawns `ffprobe`/`ffmpeg`, no shell), `probe.util.ts` (metadata + thumbnail timestamp), `VideoProcessingService` (probe → frame → thumbnail upload → `ready`), `VideoProcessingProcessor` (BullMQ consumer, failure policy).
- `src/worker.ts` + `src/worker.module.ts` — worker entrypoint (`NestFactory.createApplicationContext`, no HTTP). Only `WorkerModule` provides the processor; the API never consumes jobs.
- `src/root-modules.ts` — Config (Joi-validated), TypeORM and BullMQ root modules shared by `AppModule` and `WorkerModule`.

### Endpoints (all require `Authorization: Bearer`; owner only — other users get `404 VIDEO_NOT_FOUND`)

| Method | Path | Result |
|--------|------|--------|
| POST | `/videos` | `201` draft + presigned `PUT` URL per part (`filename`, `size_bytes` ≤ 10 GiB, `content_type`, optional `title`) |
| GET | `/videos/{public_id}/upload` | `200` uploaded parts + fresh URLs for the missing ones (resume) |
| POST | `/videos/{public_id}/upload/complete` | `202` `processing`; enqueues `process-video` (idempotent) |
| GET | `/videos/{public_id}` | `200` video (status, duration, metadata, `thumbnail_url`) |
| GET | `/videos/{public_id}/stream` | `302` to a presigned URL; the storage answers `Range` with `206` |
| GET | `/videos/{public_id}/download` | `302` to a presigned URL with `Content-Disposition: attachment` |

`VideosController` overrides the global throttler with 60 req/min per IP (the global `ThrottlerGuard` from `AuthModule` is 10 req/min on every route).

### Flow and rules

- Upload: the client `PUT`s each part directly to the storage — video bytes never pass through the API. Part size `UPLOAD_PART_SIZE_BYTES` (default 64 MiB, S3 minimum 5 MiB), limit `UPLOAD_MAX_SIZE_BYTES` (10 GiB).
- Status: `draft` (upload open) → `processing` (upload completed, job queued) → `ready` | `failed` (`processing_error`). Transitions are conditional `UPDATE ... WHERE status = ...`.
- Queue: BullMQ queue `video-processing`, job `process-video` `{ videoId }`, `jobId = videoId` (dedupe), `VIDEO_PROCESSING_ATTEMPTS` (3) with exponential `VIDEO_PROCESSING_BACKOFF_MS`. Invalid media (no video stream / no duration) fails immediately (`UnrecoverableError`); other errors retry and mark `failed` only on the last attempt.
- Storage keys: `videos/{videoId}/source` and `videos/{videoId}/thumbnail.jpg` in bucket `S3_BUCKET` (`streamtube`).
- Unique URL: `public_id` = 11-char base64url (8 random bytes), unique column, regenerated on collision.
- Env vars: `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `REDIS_HOST`, `REDIS_PORT`, `QUEUE_PREFIX`, `UPLOAD_MAX_SIZE_BYTES`, `UPLOAD_PART_SIZE_BYTES`, `UPLOAD_URL_EXPIRATION_SECONDS`, `STREAM_URL_EXPIRATION_SECONDS`, `VIDEO_PROCESSING_ATTEMPTS`, `VIDEO_PROCESSING_BACKOFF_MS` (see `.env.example`).
- `@nestjs/bullmq` stays on `^11` — the 12.x line is ESM-only and does not load under Jest in this CommonJS project.

### Testing infrastructure

- Storage, queue and FFmpeg are real in integration/e2e tests (MinIO, Redis, the container's `ffmpeg`) — see `testing-guide-nestjs-project` → `references/external-systems.md`.
- `src/test/setup-test-env.ts` (Jest `setupFiles`): BullMQ prefix `streamtube-test` (isolated from the `video-worker` service), `S3_PUBLIC_ENDPOINT` = internal endpoint, 5 MiB parts.
- Helpers: `src/test/test-entities.ts` (`ALL_ENTITIES` for test DataSources), `src/test/video-fixture.ts` (FFmpeg-generated fixtures), `src/test/presigned-upload.ts`, `src/test/video-test-data.ts`, `test/helpers/video-e2e.ts` (app bootstrap + confirmed user).
- E2E specs for the video endpoints live in `specs/*.plan.md` (generated by `/plan-test-specs`).
