---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-11-30
scope_description: "Backend foundation for video upload and processing: message queue, S3-compatible object storage usage, direct-to-storage multipart upload up to 10GB, draft pre-registration, FFmpeg worker (metadata + thumbnail), unique video URL, streaming/download delivery, status lifecycle and failure policy."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers the videos module (upload orchestration, draft pre-registration, status lifecycle, stream/download endpoints), the video worker (second entrypoint of the same codebase), and the new Compose infrastructure (object storage, queue broker, worker).
- `next-frontend/` — no open decision in this document. The phase has no UI capability bullet (video UI is out of scope per the challenge statement); the frontend only appears as the future consumer of the Cross-layer contracts decided here (TD-04, TD-05, TD-09, TD-10, TD-11).

_Inputs consulted:_ `docs/project-plan.md` (Fase 03 + "Pontos de Atenção"), `docs/diagrams/software-arch.mermaid` (Frontend → Object Storage "Streams"; API → Queue "Publishes job"; Queue → Worker "Delivers job"), prior decisions in `docs/decisions/` (phase 01 config pattern, phase 02 error format / guard / throttler), installed manifest `nestjs-project/package.json` (NestJS 11, TypeORM 0.3, `@nestjs/throttler` 6), Context7 (`/taskforcesh/bullmq`, `/websites/bullmq_io`, `/timgit/pg-boss`, `/websites/aws_amazon_awsjavascriptsdk_v3`, `/minio/docs`, `/fluent-ffmpeg/node-fluent-ffmpeg`) and the npm registry (latest versions and deprecation flags, 2026-11-30).

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the queue as `TBD`. Video processing (ffprobe + ffmpeg over files up to 10GB) must run outside the HTTP request, with retries and visibility of failures. The choice drives a new Compose service, the producer API in `VideosService` and the worker runtime (TD-07).

**Options:**

### Option A: BullMQ on Redis (`bullmq` + `@nestjs/bullmq`)
- Redis-backed job queue; official NestJS integration (`BullModule.forRootAsync`, `registerQueue`, `@InjectQueue`, `@Processor` + `WorkerHost`). Jobs support `attempts`, exponential `backoff`, custom `jobId` (dedupe), `removeOnComplete/Fail`.
- **Pros:** First-class NestJS module (same DI/config pattern as the rest of the app). Retry/backoff/dedupe built in. Redis is a light, well-known Compose service (`redis:7-alpine`). Testing guide already sketches this setup.
- **Cons:** Adds Redis as new infrastructure (one more container, one more failure point). Jobs live outside the PostgreSQL transaction — enqueue consistency must be handled explicitly (TD-12).

### Option B: BullMQ on PostgreSQL backend (`createPostgresBackend`, BullMQ 6)
- BullMQ 6 accepts a PostgreSQL backend (`pg` peer) with the same Queue/Worker API; migrations create its schema in the existing database.
- **Pros:** No new container — reuses `db`. Same job semantics as Option A.
- **Cons:** Very recent feature (BullMQ 6 line); `@nestjs/bullmq` documentation only covers Redis connections. The queue would not be a distinct service in Compose, while the architecture (and the phase deliverables) model the Message Queue as its own container. Adds queue load to the OLTP database.

### Option C: pg-boss
- PostgreSQL-native job queue (`SKIP LOCKED`), `send/work`, `retryLimit`, `retryBackoff`.
- **Pros:** No new container; jobs can be inserted in the same DB transaction as the status change (atomic enqueue).
- **Cons:** No official NestJS module (manual provider + lifecycle wiring). Same "queue is not a separate container" mismatch with the architecture as Option B. Polling-based; extra DB load.

### Option D: RabbitMQ (`amqplib` / `@nestjs/microservices`)
- AMQP broker; NestJS microservices transport or raw `amqplib` consumers.
- **Pros:** Mature broker, strong routing, management UI.
- **Cons:** No built-in delayed retry/backoff (needs DLX + TTL topology or a plugin). Heavier container. The Nest microservices transport is message-pattern oriented, not job oriented (no job state, attempts, or dedupe).

**Recommendation:** Option A (BullMQ on Redis) — official `@nestjs/bullmq` integration keeps the module/config pattern of phases 01–02, retries/backoff/dedupe cover the failure policy (TD-11) without custom code, and Redis materializes the "Message Queue" container of the architecture diagram as a real Compose service. The consistency gap of an external broker is handled by TD-12.

**Decision:** A (BullMQ on Redis)
**Libraries:** bullmq, @nestjs/bullmq

---

## TD-02: Object Storage Client Library

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage backend is fixed by the architecture (S3 in production, MinIO locally — same API). What is open is the client library used by the API (multipart orchestration, presigned URLs) and the worker (read source, write thumbnail). The library must sign multipart part uploads and GETs against an S3-compatible endpoint.

**Options:**

### Option A: AWS SDK for JavaScript v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- Modular S3 client (`CreateMultipartUploadCommand`, `UploadPartCommand`, `ListPartsCommand`, `CompleteMultipartUploadCommand`, `AbortMultipartUploadCommand`, `HeadObjectCommand`, `GetObjectCommand`, `PutObjectCommand`) + `getSignedUrl(client, command, { expiresIn })`. MinIO via `endpoint` + `forcePathStyle: true`.
- **Pros:** The production target (AWS S3) is served by its own SDK — switching MinIO → S3 is configuration only. Any command can be presigned (including `UploadPart`), which TD-04 needs. Actively released (3.1181.0).
- **Cons:** Verbose command style; two packages. Needs `forcePathStyle` and a region value even for MinIO.

### Option B: MinIO JavaScript SDK (`minio`)
- Higher-level client (`putObject`, `presignedPutObject`, `presignedGetObject`) that also talks to S3.
- **Pros:** Simpler API for basic put/get; native fit for the local server.
- **Cons:** No public API to presign individual `UploadPart` requests of a client-driven multipart upload (its multipart handling is internal to `putObject`), which blocks the direct-to-storage protocol of TD-04. Production would run on a third-party SDK against AWS.

**Recommendation:** Option A (AWS SDK v3) — it is the only option that presigns `UploadPart`, enabling the direct-to-storage multipart protocol, and keeps production S3 a configuration change. Presigned URLs must be signed with the host the *client* will call (public endpoint), so the API keeps a second client configured with the public endpoint for presigning, while server-side calls use the internal Compose host (`minio`).

**Decision:** A (AWS SDK v3)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-11-30 — Endpoints split into `S3_ENDPOINT=http://minio:9000` (server-side calls, Compose service name) and `S3_PUBLIC_ENDPOINT=http://localhost:9000` (used only to sign URLs handed to clients); documented as the single exception to the Docker Networking rule in CLAUDE.md. Rationale: resolves AMB-4 (browser cannot resolve the `minio` service name).

---

## TD-03: Bucket and Object Key Layout

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** Video sources and thumbnails need a predictable location shared by API (upload, stream, download) and worker (read source, write thumbnail), persisted as keys in the `videos` row. Bucket provisioning must happen before the first upload, in dev and in tests. "Pontos de Atenção" asks to plan storage growth/cost from the start.

**Options:**

### Option A: Single private bucket, per-video prefix
- One bucket (`S3_BUCKET`, default `streamtube`); keys `videos/{videoId}/source` and `videos/{videoId}/thumbnail.jpg`. All access through presigned URLs. Bucket created by a one-shot Compose service (`minio/mc mb --ignore-existing`).
- **Pros:** Everything for a video lives under one prefix (easy cleanup/lifecycle rules per prefix, cost accounting by prefix). One bucket to provision and configure. Keys are derived from the video id (no collision by construction).
- **Cons:** Thumbnails also require presigned (or API-mediated) access — no public CDN-style URL yet.

### Option B: Two private buckets (`videos`, `thumbnails`)
- Separate buckets per asset type with the same per-video key.
- **Pros:** Different lifecycle/storage classes per asset type at the bucket level.
- **Cons:** Two buckets to provision and configure in every environment; a video's assets are split across buckets.

### Option C: Private bucket for videos + public-read bucket for thumbnails
- Thumbnails served by plain public URLs.
- **Pros:** Thumbnails cacheable without signing.
- **Cons:** Introduces public objects before visibility rules exist (Phase 04 owns public/unlisted); thumbnails of draft videos would be world-readable.

**Recommendation:** Option A — one private bucket with a `videos/{videoId}/` prefix keeps provisioning trivial, avoids exposing draft assets before Phase 04 defines visibility, and gives a single prefix per video for future lifecycle/cost rules.

**Decision:** A (Single private bucket, per-video prefix)

---

## TD-04: Large File Upload Protocol

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** Files of up to 10GB must be uploaded without holding the API (project plan) and must be resumable after a connection failure ("Pontos de Atenção"). The protocol is a contract between backend (endpoints, storage orchestration) and the future frontend (client upload loop). Constraint from S3: a single `PUT` accepts at most 5 GiB; multipart accepts up to 10,000 parts of 5 MiB–5 GiB (last part may be smaller).

**Options:**

### Option A: `multipart/form-data` through the API (streamed to S3)
- Client posts the file to the API; the API streams it to storage (`@aws-sdk/lib-storage` `Upload`).
- **Pros:** Simplest client; API sees every byte (can validate on the fly).
- **Cons:** Every byte of a 10GB upload crosses the API process — long-lived connections, bandwidth and memory pressure on the API, timeouts. No resume: a dropped connection restarts from zero. This is the "pass the file through the API" anti-pattern.

### Option B: Single presigned `PUT` URL
- API returns one presigned URL; client uploads the whole file directly to storage.
- **Pros:** API out of the data path; one request.
- **Cons:** S3 single `PUT` limit is 5 GiB — cannot reach 10GB. No resume.

### Option C: S3 multipart upload with presigned part URLs, orchestrated by the API
- API `CreateMultipartUpload` + returns presigned `UploadPart` URLs; client `PUT`s parts directly to storage (collecting `ETag`s); API `CompleteMultipartUpload`. Resume = API lists uploaded parts (`ListParts`) and re-signs only the missing ones.
- **Pros:** API never touches file bytes (only small JSON calls). Reaches 10GB (and beyond). Resumable at part granularity. Native S3/MinIO feature — no extra server.
- **Cons:** Client logic is more complex (part loop, ETag collection). Storage must allow CORS and expose `ETag` for browser clients. Abandoned uploads leave incomplete parts until aborted.

### Option D: tus protocol (`@tus/server` + `@tus/s3-store`)
- Open resumable-upload protocol; a tus server endpoint receives chunks and writes them to S3.
- **Pros:** Standardized resume semantics; ready-made clients (`tus-js-client`, Uppy).
- **Cons:** Chunks still flow through a Node server (the tus endpoint) — the API process (or a new service) carries the 10GB. Extra dependency and endpoint family outside the REST conventions of the project.

**Recommendation:** Option C (S3 multipart with presigned part URLs) — it is the only option that keeps every byte out of the API *and* supports both 10GB and resume, using a native storage feature with no extra server; the client complexity is the cost of the "sem travar" requirement.

**Decision:** C (S3 multipart upload with presigned part URLs)

---

## TD-05: Upload Limits and Part Sizing Policy

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** TD-04 (Option C) needs a part size, a maximum file size, an accepted content-type list and a presigned URL lifetime. These values appear in the DTO validation, the env schema, `compose.yaml`/`.env.example`, the client upload loop and the tests (which cannot upload 10GB and need small parts). Depends on TD-04.

**Options:**

### Option A: Server-defined part size, all part URLs returned at initiation
- `UPLOAD_PART_SIZE_BYTES` (default 64 MiB, min 5 MiB) and `UPLOAD_MAX_SIZE_BYTES` (default 10 GiB = 10737418240) in env. Client declares `size`; API rejects > max, computes `part_count = ceil(size / part_size)` and returns every presigned part URL at once (TTL `UPLOAD_URL_EXPIRATION_SECONDS`, default 21600 = 6h). Completion verifies the real object size with `HeadObject`. Content types limited to `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska`.
- **Pros:** Client needs no sizing logic. 10 GiB / 64 MiB = 160 parts — one JSON response, two API calls per upload (initiate + complete), which also keeps the inherited per-IP throttler out of the way. Tests set part size to 5 MiB through env.
- **Cons:** A large response for big files (160 URLs). URLs can expire on very slow links — mitigated by the resume endpoint, which re-signs missing parts.

### Option B: Client-chosen part size within S3 bounds
- Client sends `part_size` in [5 MiB, 5 GiB] with `part_count ≤ 10,000`.
- **Pros:** Client can tune for its network.
- **Cons:** More validation surface and more client logic; no product need for tuning was identified.

### Option C: Lazy per-part signing
- Initiation returns only the upload id; client requests a URL per part.
- **Pros:** Short-lived URLs; tiny responses.
- **Cons:** 160 extra API calls per 10GB upload — collides with the inherited rate limiter (10 req/min/IP, phase-02-auth/TD-08) and adds load to the API.

**Recommendation:** Option A — server-defined sizing keeps the client loop trivial and the API call count constant (initiate + complete, plus resume when needed), and env-configurable part size makes the real multipart flow testable with small fixtures.

**Decision:** A (Server-defined part size, all part URLs at initiation)

---

## TD-06: Draft Pre-registration and Upload Session State

**Scope:** Backend

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** The video must exist as a draft as soon as the upload starts. The multipart session state (`UploadId`, object key, part count) must survive across the initiate → resume → complete calls, and must be owned by the video's channel.

**Options:**

### Option A: Upload session stored on the `videos` row
- Initiate creates the storage multipart upload and inserts the `videos` row (`status = draft`) with `source_key`, `upload_id`, `size_bytes`, `content_type`, `part_count`; `upload_id` is cleared on completion. Title defaults to the original filename without extension (editing is Phase 04). If the insert fails, the multipart upload is aborted (compensation).
- **Pros:** One table, one owner check, no join. The draft row *is* the upload session — the capability is satisfied by construction.
- **Cons:** Upload-only columns live on the main entity (nullable after completion).

### Option B: Separate `video_uploads` table
- `videos` row for the draft + 1:1 `video_uploads` row for the session.
- **Pros:** Keeps the video entity free of transport-specific columns; could support multiple sessions/history.
- **Cons:** Extra table, relation and transaction for a strict 1:1 with no current need for history.

### Option C: Upload session in Redis with TTL
- Draft row in PostgreSQL; session in Redis (TD-01's broker).
- **Pros:** Automatic expiry of abandoned sessions.
- **Cons:** Splits one aggregate across two stores; resume breaks if Redis is flushed; couples upload correctness to the queue broker.

**Recommendation:** Option A — the draft row already carries ownership and status, so storing the multipart session on it gives atomic pre-registration with the least schema and no cross-store consistency issue.

**Decision:** A (Upload session stored on the `videos` row)

**Revisions:**
- 2026-11-30 — Title is optional in the initiate request; when absent it falls back to the original filename without extension (full editing stays in Phase 04). Rationale: resolves AMB-2 (data collected at pre-registration).

---

## TD-07: Video Worker Runtime

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The architecture has a separate "Video Worker (FFmpeg)" container. CPU-heavy FFmpeg work must not compete with the API event loop. The worker needs the `videos` entity/repository, the storage client and the queue consumer. Depends on TD-01.

**Options:**

### Option A: Separate container, second entrypoint of the same NestJS codebase
- `src/worker.ts` boots `NestFactory.createApplicationContext(WorkerModule)` (no HTTP); `WorkerModule` imports config, TypeORM, storage and registers the `@Processor`. Compose service `video-worker` uses the same image (with `ffmpeg` installed) and runs the worker entrypoint.
- **Pros:** Matches the architecture container. Reuses entities, config namespaces, storage service and tests of the existing codebase. Scales independently (`docker compose up --scale video-worker=N`).
- **Cons:** The image grows with FFmpeg for the API too (same image). Two processes to keep running in dev.

### Option B: `@Processor` inside the API process
- Register the processor in the API's `VideosModule`.
- **Pros:** Zero new runtime; simplest wiring.
- **Cons:** FFmpeg child processes and job concurrency compete with HTTP handling — contradicts the "sem impacto na performance" requirement and the architecture's separate worker container.

### Option C: Separate subproject (e.g., `video-worker/` package or another language)
- Independent service with its own manifest.
- **Pros:** Full isolation; can use a language with better media tooling.
- **Cons:** Duplicates entities, config, DB access and test setup; a new subproject outside the monorepo layout decided in phase 01.

**Recommendation:** Option A — a separate container satisfies the architecture and isolates FFmpeg load from the API while reusing the existing NestJS modules, entities and test infrastructure instead of duplicating them.

**Decision:** A (Separate container, second entrypoint of the same codebase)

---

## TD-08: Metadata Extraction and Thumbnail Generation

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The worker must extract duration and technical metadata and produce a thumbnail from a frame, for sources of up to 10GB stored in S3/MinIO. Depends on TD-02 and TD-07.

**Options:**

### Option A: System `ffprobe`/`ffmpeg` via `node:child_process`, reading a presigned GET URL
- `ffprobe -v error -print_format json -show_format -show_streams <url>` → duration, size, bit rate, container, video/audio codec, width, height, frame rate. `ffmpeg -ss <t> -i <url> -frames:v 1 -vf scale=1280:-2 <tmp>.jpg` → thumbnail uploaded to `videos/{id}/thumbnail.jpg`. FFmpeg's HTTP input uses range requests, so only the needed bytes are read. Frame time = 10% of duration (avoids black intro frames; falls back to 0 for very short clips).
- **Pros:** No Node wrapper dependency; full control of arguments and exit codes. No full download of a 10GB file. FFmpeg installed from the OS package manager in the image.
- **Cons:** Must parse ffprobe JSON and handle process errors/timeouts manually.

### Option B: `fluent-ffmpeg`
- Fluent Node wrapper (`ffprobe()`, `screenshots()`).
- **Pros:** Convenient API; many examples.
- **Cons:** Deprecated on npm ("Package no longer supported", 2.1.3) and the repository is archived — unacceptable for a new dependency.

### Option C: Download the full object to local disk, then run FFmpeg locally
- `GetObject` stream → temp file → ffprobe/ffmpeg on the file.
- **Pros:** Works for any container layout without HTTP seeking.
- **Cons:** Copies up to 10GB per job (disk + time) only to read headers and one frame.

### Option D: Bundled static binaries via npm (`ffmpeg-static`, `@ffprobe-installer/ffprobe`)
- Binaries downloaded at `npm install`.
- **Pros:** No OS package step.
- **Cons:** Binary download at install time (problematic behind proxies), platform-specific artifacts in `node_modules`; still needs manual spawning (same code as A).

**Recommendation:** Option A — spawning the OS-installed `ffprobe`/`ffmpeg` against a presigned URL avoids both a deprecated wrapper and copying 10GB per job, and the frame at 10% of the duration gives a representative thumbnail.

**Decision:** A (System ffprobe/ffmpeg via child_process over a presigned URL)
**Libraries:** ffmpeg

---

## TD-09: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a URL that never conflicts with another video ("Pontos de Atenção": short and unique). The identifier is part of the public contract (frontend routes in later phases) and must exist from pre-registration on, independent of the title (editable in Phase 04).

**Options:**

### Option A: Expose the UUID primary key
- URL `/videos/{uuid}`.
- **Pros:** No extra column; uniqueness guaranteed.
- **Cons:** 36-character URLs, not "short"; exposes the internal PK as the public handle forever.

### Option B: Random 11-character base64url public id
- `crypto.randomBytes(8).toString('base64url')` (64 bits → 11 chars), stored in `public_id varchar(11) UNIQUE`; on the (astronomically rare) unique violation, regenerate and retry.
- **Pros:** Short, opaque, non-sequential (not enumerable). Uniqueness enforced by the database constraint. No new dependency (Node `crypto`).
- **Cons:** Extra column/index; retry path for collisions.

### Option C: Sqids/Hashids of a sequential integer
- Encode an auto-increment id into a short string.
- **Pros:** Short and collision-free by construction.
- **Cons:** Needs a sequential id besides the UUID PK; reversible encoding leaks creation order and volume; extra dependency.

### Option D: Title slug + random suffix
- `my-video-title-x7k2`.
- **Pros:** Human-readable URLs.
- **Cons:** Title is a filename at pre-registration and editable later (Phase 04) — the URL would either go stale or change, breaking shared links.

**Recommendation:** Option B — an 11-char random base64url id is short, opaque and conflict-free under a DB unique constraint, with no dependency and no coupling to the editable title.

**Decision:** B (Random 11-character base64url public id)

---

## TD-10: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Playback must start without downloading the whole file (HTTP range requests → `206 Partial Content`), and the user must be able to download the file. The architecture diagram draws `Frontend → Object Storage: Streams`. The inherited global throttler (10 req/min per IP) applies to every API route. Depends on TD-02 and TD-09.

**Options:**

### Option A: API proxies bytes with Range support
- `GET /videos/{id}/stream` parses `Range`, calls `GetObject` with that range and pipes the body with `206`, `Content-Range`, `Accept-Ranges`; download pipes the whole object with `Content-Disposition: attachment`.
- **Pros:** Single origin; authorization evaluated on every byte range; 206 produced by our own code.
- **Cons:** All playback/download bandwidth (up to 10GB per file) crosses the API — the same load the upload strategy avoids. Every seek is an API request subject to the throttler. Diverges from the architecture diagram.

### Option B: API authorizes and redirects (`302`) to a short-lived presigned GET URL
- `GET /videos/{id}/stream` → `302 Location: <presigned GetObject>`; storage serves `Range` → `206` natively. `GET /videos/{id}/download` → `302` to a presigned URL with `ResponseContentDisposition=attachment; filename="..."`. TTL `STREAM_URL_EXPIRATION_SECONDS` (default 3600).
- **Pros:** Matches the architecture (frontend streams from storage). API stays out of the data path for 10GB files. One API call per playback/download, so the throttler is not hit by seeks. S3/MinIO range support is battle-tested.
- **Cons:** A leaked URL is valid until its TTL expires. Requires storage reachable by the client at the public endpoint used for signing (TD-02).

### Option C: Adaptive streaming (HLS/DASH)
- Worker transcodes to segmented renditions + manifest.
- **Pros:** Adaptive bitrate, best playback UX.
- **Cons:** Transcoding is not a Phase 03 capability (only metadata + thumbnail); multiplies storage and processing cost.

**Recommendation:** Option B — redirecting to presigned URLs follows the documented architecture, keeps multi-GB transfers out of the API (consistent with TD-04), and lets the storage serve `206 Partial Content`; the TTL bounds URL leakage.

**Decision:** B (302 redirect to short-lived presigned GET URL)

---

## TD-11: Video Status Lifecycle and Processing Failure Policy

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The status is persisted in the database and exposed to the client (polling until the video is ready). It must say what happens when processing fails (corrupt file, ffprobe error, storage unavailable). Depends on TD-01.

**Options:**

### Option A: Four states — `draft → processing → ready | failed`
- `draft` at initiate; `processing` when the upload is completed and the job enqueued; `ready` when metadata + thumbnail are stored; `failed` only after the job's last attempt (BullMQ `attempts: 3`, exponential backoff 5s), with `processing_error` (text) set. Invalid source (ffprobe finds no video stream) fails immediately without retries (`UnrecoverableError`). Stream/download only for `ready`. No reprocess endpoint in this phase.
- **Pros:** Mirrors the lifecycle stated for the phase; transient errors retried, permanent errors surfaced quickly; status is a single column.
- **Cons:** "Upload in progress" and "uploaded, waiting in queue" are not distinguished (both visible as `draft`/`processing`).

### Option B: Fine-grained states (`uploading`, `uploaded`, `queued`, `processing`, `ready`, `failed`)
- **Pros:** Richer progress reporting.
- **Cons:** More transitions to keep consistent across API and worker for no requirement of this phase.

### Option C: Two independent columns (`upload_status`, `processing_status`)
- **Pros:** Orthogonal concerns modeled separately.
- **Cons:** Invalid combinations become representable; every reader must combine two fields.

**Recommendation:** Option A — four states cover the required "rascunho → processando → pronto/erro" cycle with one column, BullMQ retries absorb transient failures, and `failed` + `processing_error` makes permanent failures observable in the database.

**Decision:** A (`draft → processing → ready | failed` + BullMQ retries)

---

## TD-12: Job Publication Consistency (status change + enqueue)

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Completing the upload changes the video to `processing` in PostgreSQL and publishes a job to Redis (TD-01) — two systems without a shared transaction. A crash between them could leave a video in `processing` with no job, or a job for a video still in `draft`. Depends on TD-01 and TD-11.

**Options:**

### Option A: Commit first, then enqueue with deterministic `jobId`; idempotent completion
- Transition `draft → processing` (conditional update) commits; then `queue.add('process-video', { videoId }, { jobId: videoId })`. If enqueue fails, the request fails and the client retries `complete`: for a video already in `processing` the call re-enqueues (BullMQ ignores a duplicate `jobId`). Worker re-checks the status before processing.
- **Pros:** No extra table or poller. Duplicate jobs impossible (dedupe by `jobId`). Recovery path is the same endpoint the client already calls.
- **Cons:** Relies on the client retrying after an enqueue failure; a video can stay in `processing` until it does.

### Option B: Transactional outbox
- Insert an `outbox` row in the same transaction; a relay polls and publishes to the queue.
- **Pros:** Atomic intent; no dependency on client retry.
- **Cons:** New table, relay process and cleanup — a second queue in front of the queue.

### Option C: Enqueue first, then update status
- **Pros:** Simple.
- **Cons:** The worker can pick the job before the commit and see `draft`; a failed DB update leaves an orphan job.

**Recommendation:** Option A — deterministic `jobId` + idempotent completion closes the gap with no new infrastructure; the outbox's guarantees are not worth a second queue at this stage.

**Decision:** A (Commit, then enqueue with deterministic `jobId`; idempotent completion)

---

## TD-13: Access Policy for Video Endpoints in Phase 03

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário", "URL única por vídeo, sem conflito com outros vídeos"

**Context:** Phase 03 produces playable videos, but visibility (public/unlisted) and draft → publish are Phase 04 capabilities, and anonymous viewing is Phase 05. Someone must be allowed to stream/download a `ready` video now, without pre-empting those phases. The inherited `JwtAuthGuard` is global with `@Public()` opt-out (phase 02).

**Options:**

### Option A: Owner-only
- All video endpoints require a JWT; reads/stream/download only for the channel owner (`channel.user_id = sub`); other users get `404` (no existence leak).
- **Pros:** Does not decide visibility on behalf of Phase 04/05; drafts never leak. Reuses the global guard as is.
- **Cons:** Unique URL cannot be shared with others until Phase 04 opens access.

### Option B: Any authenticated user can stream/download `ready` videos
- **Pros:** Lets sharing be exercised now.
- **Cons:** De-facto "public to logged users" visibility before Phase 04 defines visibility rules.

### Option C: Anonymous access to `ready` videos by unique URL
- **Pros:** Matches the final product for public videos.
- **Cons:** Implements Phase 05's anonymous access and Phase 04's unlisted semantics early, with no publish step.

**Recommendation:** Option A — owner-only access keeps Phase 03 inside its boundary (visibility and anonymous viewing belong to Phases 04 and 05) and never exposes drafts; access widens later by changing the authorization check, not the URL.

**Decision:** A (Owner-only)

---

## TD-14: Rate Limiting on Video Endpoints

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** phase-02-auth/TD-08 intended throttling scoped to auth, but the `ThrottlerGuard` is registered as `APP_GUARD` (global) with 10 requests/min per IP; only `AppController` opts out (`@SkipThrottle()`). Video endpoints (initiate, resume, complete, status polling, stream/download redirects) would inherit that limit.

**Options:**

### Option A: Inherit the global limit (10 req/min/IP)
- **Pros:** No change.
- **Cons:** Status polling during processing plus upload calls exhaust 10/min quickly, causing spurious 429s for legitimate owners.

### Option B: `@SkipThrottle()` on the videos controller
- **Pros:** No spurious 429s.
- **Cons:** Removes abuse protection from endpoints that create storage sessions.

### Option C: Controller-level override with a higher limit
- `@Throttle({ default: { limit: 60, ttl: 60000 } })` on the videos controller (same named throttler, per IP).
- **Pros:** Keeps protection while fitting the call pattern (TD-05 keeps upload calls constant; TD-10 makes playback one call). Uses the inherited `@nestjs/throttler` mechanism — no new dependency.
- **Cons:** One more number to tune.

**Recommendation:** Option C — a controller-scoped `@Throttle` override keeps abuse protection with a limit sized for upload + polling + redirects, using the throttler already in the stack.

**Decision:** C (Controller-level `@Throttle` override)

---

## TD-15: Object Storage and Queue Strategy in Tests

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Serviço de processamento em segundo plano (filas)"

**Context:** The `testing-guide-nestjs-project` skill (written before storage was chosen) prescribes a **local filesystem** adapter for object storage in tests and real Docker for the queue. Presigned multipart URLs (TD-04, TD-10) cannot be produced by a filesystem adapter, and the phase requires storage, queue and worker to be exercised for real. FFmpeg must run in the container that executes the tests.

**Options:**

### Option A: Real MinIO + real Redis from Compose in integration/e2e tests
- Integration and e2e tests use the `minio` and `redis` services; tests use a dedicated bucket prefix/queue cleanup per suite; fixtures are tiny videos generated with `ffmpeg -f lavfi` inside the test container. Unit tests keep mocking the storage/queue ports.
- **Pros:** Exercises the real S3 protocol (presign, multipart, range, CORS-free server calls), the real queue and the real FFmpeg — what the phase must prove. No adapter that exists only for tests.
- **Cons:** Integration suites depend on more containers being up; slower than in-memory. Diverges from the current testing-guide text, which must be updated.

### Option B: Local filesystem adapter for storage (as in the testing guide)
- **Pros:** Follows the guide literally; no MinIO needed in tests.
- **Cons:** Cannot presign multipart parts or serve range requests — the core of TD-04/TD-10 would be untested. Adds a production-unused adapter.

### Option C: Mock the S3 client (`aws-sdk-client-mock`) and queue
- **Pros:** Fast, deterministic.
- **Cons:** Tests the mock, not the protocol; explicitly discouraged when the real service can run in Compose.

**Recommendation:** Option A — the phase's risk lies in the storage protocol, queue and FFmpeg integration, which only real services exercise; the testing guide's storage section must be updated to match.

**Decision:** A (Real MinIO + Redis + FFmpeg from Compose)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Message Queue Technology | BullMQ on Redis | A (BullMQ on Redis) |
| TD-02 | Backend | Object Storage Client Library | AWS SDK v3 | A (AWS SDK v3) |
| TD-03 | Backend | Bucket and Object Key Layout | Single private bucket, per-video prefix | A (Single private bucket, per-video prefix) |
| TD-04 | Cross-layer | Large File Upload Protocol | S3 multipart with presigned part URLs | C (S3 multipart upload with presigned part URLs) |
| TD-05 | Cross-layer | Upload Limits and Part Sizing Policy | Server-defined part size, all URLs at initiation | A (Server-defined part size, all part URLs at initiation) |
| TD-06 | Backend | Draft Pre-registration and Upload Session State | Session on the `videos` row | A (Upload session stored on the `videos` row) |
| TD-07 | Backend | Video Worker Runtime | Separate container, same codebase | A (Separate container, second entrypoint of the same codebase) |
| TD-08 | Backend | Metadata Extraction and Thumbnail Generation | System ffprobe/ffmpeg over presigned URL | A (System ffprobe/ffmpeg via child_process over a presigned URL) |
| TD-09 | Cross-layer | Unique Video URL Identifier | 11-char random base64url `public_id` | B (Random 11-character base64url public id) |
| TD-10 | Cross-layer | Streaming and Download Delivery | 302 to presigned GET URL | B (302 redirect to short-lived presigned GET URL) |
| TD-11 | Cross-layer | Video Status Lifecycle and Failure Policy | `draft → processing → ready \| failed` + retries | A (`draft → processing → ready \| failed` + BullMQ retries) |
| TD-12 | Backend | Job Publication Consistency | Commit, then enqueue with `jobId`; idempotent completion | A (Commit, then enqueue with deterministic `jobId`; idempotent completion) |
| TD-13 | Cross-layer | Access Policy for Video Endpoints | Owner-only | A (Owner-only) |
| TD-14 | Backend | Rate Limiting on Video Endpoints | Controller-level `@Throttle` override | C (Controller-level `@Throttle` override) |
| TD-15 | Backend | Object Storage and Queue Strategy in Tests | Real MinIO + Redis + FFmpeg | A (Real MinIO + Redis + FFmpeg from Compose) |
