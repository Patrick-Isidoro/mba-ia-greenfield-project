---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 23
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-11-30 21:44:49.964926082 -0300"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30 21:41:34.154828140 -0300"
issues:
  - id: AMB-1
    status: open
    summary: "Unit of the 10GB upload limit (GiB vs decimal GB) is not stated"
  - id: AMB-2
    status: open
    summary: "Data collected at draft pre-registration (title source) is not defined"
  - id: AMB-3
    status: open
    summary: "Download delivers which file (original upload vs processed rendition)"
  - id: AMB-4
    status: open
    summary: "Client-facing storage host for presigned URLs vs Compose service-name rule"
  - id: DG-1
    status: open
    summary: "Phase 02 left npm run lint failing (150 errors) — Phase 03 DoD cannot pass"
  - id: DG-2
    status: open
    summary: "Phase 02 migration test breaks on migrated DB and Jest never exits"
  - id: ICC-1
    status: open
    summary: "TD-15 (real MinIO in tests) contradicts testing-guide local storage adapter"
  - id: ICC-2
    status: open
    summary: "phase-02-auth/TD-08 says throttler scoped to auth; code registers it globally"
  - id: OQ-1
    status: open
    summary: "TD-01 pending — Message Queue Technology"
  - id: OQ-2
    status: open
    summary: "TD-02 pending — Object Storage Client Library"
  - id: OQ-3
    status: open
    summary: "TD-03 pending — Bucket and Object Key Layout"
  - id: OQ-4
    status: open
    summary: "TD-04 pending — Large File Upload Protocol"
  - id: OQ-5
    status: open
    summary: "TD-05 pending — Upload Limits and Part Sizing Policy"
  - id: OQ-6
    status: open
    summary: "TD-06 pending — Draft Pre-registration and Upload Session State"
  - id: OQ-7
    status: open
    summary: "TD-07 pending — Video Worker Runtime"
  - id: OQ-8
    status: open
    summary: "TD-08 pending — Metadata Extraction and Thumbnail Generation"
  - id: OQ-9
    status: open
    summary: "TD-09 pending — Unique Video URL Identifier"
  - id: OQ-10
    status: open
    summary: "TD-10 pending — Streaming and Download Delivery"
  - id: OQ-11
    status: open
    summary: "TD-11 pending — Video Status Lifecycle and Processing Failure Policy"
  - id: OQ-12
    status: open
    summary: "TD-12 pending — Job Publication Consistency"
  - id: OQ-13
    status: open
    summary: "TD-13 pending — Access Policy for Video Endpoints in Phase 03"
  - id: OQ-14
    status: open
    summary: "TD-14 pending — Rate Limiting on Video Endpoints"
  - id: OQ-15
    status: open
    summary: "TD-15 pending — Object Storage and Queue Strategy in Tests"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

- **AMB-1** — The capability "Upload de vídeos com suporte a arquivos de até 10GB" does not say whether 10GB means 10 GiB (10,737,418,240 bytes) or 10 GB (10,000,000,000 bytes); `phase-03-videos/TD-05` recommends `UPLOAD_MAX_SIZE_BYTES = 10 GiB`. The boundary value is observable (a 10,000,000,001-byte file is accepted under GiB and rejected under GB). Explicit choice: (a) 10 GiB = 10737418240 bytes (TD-05 as written); (b) 10 GB = 10000000000 bytes.
- **AMB-2** — "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload" does not define which data the client must send at pre-registration. Title/description editing is Phase 04 ("Edição das informações do vídeo: título, descrição..."), but the draft needs a title column value now. `phase-03-videos/TD-06` suggests title = original filename without extension. Explicit choice: (a) title derived from the filename, not sent by the client (edited in Phase 04); (b) title required in the initiate request; (c) title optional in the request, falling back to the filename.
- **AMB-3** — "Download do vídeo pelo usuário" does not say which file is downloaded. Phase 03 has no transcoding capability (only metadata + thumbnail), so the only file is the original upload. Explicit choice: (a) download returns the original uploaded file with its original filename; (b) defer download until a processed rendition exists (would leave the bullet uncovered).
- **AMB-4** — `phase-03-videos/TD-02` and `phase-03-videos/TD-10` require presigned URLs signed for the host the *client* calls, while the project rule (root `CLAUDE.md` → Docker Networking) mandates Compose service names (`minio`) for every host configuration. A browser on the host cannot resolve `minio`. Explicit choice: (a) two settings — `S3_ENDPOINT=http://minio:9000` for server-side calls (rule respected) and `S3_PUBLIC_ENDPOINT=http://localhost:9000` used only to sign client-facing URLs (documented exception in CLAUDE.md); (b) sign with `minio:9000` and require a hosts-file entry on developer machines.

### Missing Decisions

_None._ Every capability bullet maps to ≥1 TD in `## Capability Coverage`; the error response format for `nestjs-project/` is inherited from `phase-02-auth/TD-07`.

### Dependency Gaps

- **DG-1** — Phase 03's Definition of Done requires `npm run lint` to pass, but the codebase inherited from Phase 02 fails it: baseline run on 2026-11-30 (`feature/phase-03-videos` before any Phase 03 change) reports 150 errors / 40 warnings, all type-aware rules (`no-unsafe-member-access`, `no-unsafe-assignment`, `unbound-method`, …), concentrated in Phase 02 test files (`test/auth.e2e-spec.ts`, `src/auth/auth.service.spec.ts`, `src/mail/mail.service.integration-spec.ts`, `src/channels/channels.service.spec.ts`, …) and `src/channels/channels.service.ts`. Phase 02's deliverables list `tsc` and the test suites but not lint. Explicit choice: (a) add a remediation SI at the start of Phase 03 that fixes the existing lint errors without behavior change; (b) open a separate `bugfix/*` branch before Phase 03 (blocks this phase until merged).
- **DG-2** — The inherited test suite is not green on a migrated database: `src/database/migrations.integration-spec.ts` drops tables but not the `verification_tokens_type_enum` type, so re-running the migrations fails with `type "verification_tokens_type_enum" already exists` (1 failed / 144). Jest also never exits after `npm test` (open handle reported from the mailer's Handlebars adapter → `@css-inline/css-inline`), so the command hangs. Phase 03 must extend this same migration test with the `videos` migration. Explicit choice: (a) fix the migration test (drop managed enum types too) and the hanging run in the Phase 03 migration SI / remediation SI; (b) fix in a separate `bugfix/*` branch first.

### Inherited Constraint Conflicts

- **ICC-1** — `phase-03-videos/TD-15` recommends real MinIO + Redis + FFmpeg in integration/e2e tests, while the inherited `## Testing Requirements` row "Service with side-effect dep (email, storage) — Integration: real capture service (Mailpit) or local adapter" and the `testing-guide-nestjs-project` external-systems reference prescribe a **local filesystem adapter** for object storage. A filesystem adapter cannot presign multipart parts or serve range requests. Explicit choice: (a) TD-15 prevails; Phase 03 updates the testing guide's Object Storage section to "real MinIO (Docker)"; (b) keep the guide and build a filesystem adapter for tests (TD-15 Option B).
- **ICC-2** — `phase-02-auth/TD-08`'s Recommendation states "scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`", but `APP_GUARD` providers are global in NestJS: the inherited behavior is a 10 req/min per-IP limit on **every** route (only `AppController` opts out). `phase-03-videos/TD-14` assumes the global behavior and overrides it on the videos controller. Explicit choice: (a) keep the global guard, apply TD-14's controller override, and record the drift as a Revision on `phase-02-auth/TD-08`; (b) move throttling to auth-only (changes Phase 02 behavior; out of this phase's scope).

### Unresolved Open Questions

- **OQ-1** — TD-01 pending — Message Queue Technology. Resolution: fill the **Decision:** field of TD-01 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate 03.
- **OQ-2** — TD-02 pending — Object Storage Client Library. Resolution: fill the **Decision:** field of TD-02, then re-run /plan-validate 03.
- **OQ-3** — TD-03 pending — Bucket and Object Key Layout. Resolution: fill the **Decision:** field of TD-03, then re-run /plan-validate 03.
- **OQ-4** — TD-04 pending — Large File Upload Protocol. Resolution: fill the **Decision:** field of TD-04, then re-run /plan-validate 03.
- **OQ-5** — TD-05 pending — Upload Limits and Part Sizing Policy. Resolution: fill the **Decision:** field of TD-05, then re-run /plan-validate 03.
- **OQ-6** — TD-06 pending — Draft Pre-registration and Upload Session State. Resolution: fill the **Decision:** field of TD-06, then re-run /plan-validate 03.
- **OQ-7** — TD-07 pending — Video Worker Runtime. Resolution: fill the **Decision:** field of TD-07, then re-run /plan-validate 03.
- **OQ-8** — TD-08 pending — Metadata Extraction and Thumbnail Generation. Resolution: fill the **Decision:** field of TD-08, then re-run /plan-validate 03.
- **OQ-9** — TD-09 pending — Unique Video URL Identifier. Resolution: fill the **Decision:** field of TD-09, then re-run /plan-validate 03.
- **OQ-10** — TD-10 pending — Streaming and Download Delivery. Resolution: fill the **Decision:** field of TD-10, then re-run /plan-validate 03.
- **OQ-11** — TD-11 pending — Video Status Lifecycle and Processing Failure Policy. Resolution: fill the **Decision:** field of TD-11, then re-run /plan-validate 03.
- **OQ-12** — TD-12 pending — Job Publication Consistency. Resolution: fill the **Decision:** field of TD-12, then re-run /plan-validate 03.
- **OQ-13** — TD-13 pending — Access Policy for Video Endpoints in Phase 03. Resolution: fill the **Decision:** field of TD-13, then re-run /plan-validate 03.
- **OQ-14** — TD-14 pending — Rate Limiting on Video Endpoints. Resolution: fill the **Decision:** field of TD-14, then re-run /plan-validate 03.
- **OQ-15** — TD-15 pending — Object Storage and Queue Strategy in Tests. Resolution: fill the **Decision:** field of TD-15, then re-run /plan-validate 03.

### UI Coverage Gaps

_None._ (no UI scope in this phase)

## Resolved Issues

_No issues resolved yet._
