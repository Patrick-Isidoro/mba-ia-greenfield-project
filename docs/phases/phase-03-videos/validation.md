---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-11-30 23:16:02.151609836 -0300"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30 23:12:42.272528925 -0300"
issues:
  - id: AMB-1
    status: resolved
    summary: "Unit of the 10GB upload limit (GiB vs decimal GB) is not stated"
    resolved_by: clarification
  - id: AMB-2
    status: resolved
    summary: "Data collected at draft pre-registration (title source) is not defined"
    resolved_by: phase-03-videos/TD-06
  - id: AMB-3
    status: resolved
    summary: "Download delivers which file (original upload vs processed rendition)"
    resolved_by: clarification
  - id: AMB-4
    status: resolved
    summary: "Client-facing storage host for presigned URLs vs Compose service-name rule"
    resolved_by: phase-03-videos/TD-02
  - id: DG-1
    status: resolved
    summary: "Phase 02 left npm run lint failing (150 errors) — Phase 03 DoD cannot pass"
    resolved_by: clarification
  - id: DG-2
    status: resolved
    summary: "Phase 02 migration test breaks on migrated DB and Jest never exits"
    resolved_by: clarification
  - id: ICC-1
    status: resolved
    summary: "TD-15 (real MinIO in tests) contradicts testing-guide local storage adapter"
    resolved_by: phase-03-videos/TD-15
  - id: ICC-2
    status: resolved
    summary: "phase-02-auth/TD-08 says throttler scoped to auth; code registers it globally"
    resolved_by: phase-02-auth/TD-08
  - id: OQ-1
    status: resolved
    summary: "TD-01 pending — Message Queue Technology"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: "TD-02 pending — Object Storage Client Library"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: "TD-03 pending — Bucket and Object Key Layout"
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: "TD-04 pending — Large File Upload Protocol"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: "TD-05 pending — Upload Limits and Part Sizing Policy"
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: "TD-06 pending — Draft Pre-registration and Upload Session State"
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: "TD-07 pending — Video Worker Runtime"
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: "TD-08 pending — Metadata Extraction and Thumbnail Generation"
    resolved_by: phase-03-videos/TD-08
  - id: OQ-9
    status: resolved
    summary: "TD-09 pending — Unique Video URL Identifier"
    resolved_by: phase-03-videos/TD-09
  - id: OQ-10
    status: resolved
    summary: "TD-10 pending — Streaming and Download Delivery"
    resolved_by: phase-03-videos/TD-10
  - id: OQ-11
    status: resolved
    summary: "TD-11 pending — Video Status Lifecycle and Processing Failure Policy"
    resolved_by: phase-03-videos/TD-11
  - id: OQ-12
    status: resolved
    summary: "TD-12 pending — Job Publication Consistency"
    resolved_by: phase-03-videos/TD-12
  - id: OQ-13
    status: resolved
    summary: "TD-13 pending — Access Policy for Video Endpoints in Phase 03"
    resolved_by: phase-03-videos/TD-13
  - id: OQ-14
    status: resolved
    summary: "TD-14 pending — Rate Limiting on Video Endpoints"
    resolved_by: phase-03-videos/TD-14
  - id: OQ-15
    status: resolved
    summary: "TD-15 pending — Object Storage and Queue Strategy in Tests"
    resolved_by: phase-03-videos/TD-15
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._ (no UI scope in this phase)

## Resolved Issues

- **AMB-1** _(resolved_by clarification)_ — Unit of the 10GB upload limit (GiB vs decimal GB) is not stated. 10GB = 10 GiB = 10737418240 bytes (`UPLOAD_MAX_SIZE_BYTES`), as in TD-05.
- **AMB-2** _(resolved_by phase-03-videos/TD-06)_ — Data collected at draft pre-registration (title source) is not defined. Title optional at initiate, falls back to the filename without extension — Revision appended to TD-06.
- **AMB-3** _(resolved_by clarification)_ — Download delivers which file (original upload vs processed rendition). Download returns the original uploaded file with its original filename (no rendition exists in Phase 03).
- **AMB-4** _(resolved_by phase-03-videos/TD-02)_ — Client-facing storage host for presigned URLs vs Compose service-name rule. `S3_ENDPOINT=http://minio:9000` for server-side calls + `S3_PUBLIC_ENDPOINT` only to sign client-facing URLs — Revision appended to TD-02; exception documented in CLAUDE.md during implementation.
- **DG-1** _(resolved_by clarification)_ — Phase 02 left npm run lint failing (150 errors) — Phase 03 DoD cannot pass. Remediation SI at the start of Phase 03 fixes the inherited lint errors without behavior change.
- **DG-2** _(resolved_by clarification)_ — Phase 02 migration test breaks on migrated DB and Jest never exits. Remediation inside Phase 03: migration test drops managed enum types and covers the videos migration; Jest open-handle hang fixed.
- **ICC-1** _(resolved_by phase-03-videos/TD-15)_ — TD-15 (real MinIO in tests) contradicts testing-guide local storage adapter. TD-15 prevails; Phase 03 updates the testing guide Object Storage section to real MinIO (Docker).
- **ICC-2** _(resolved_by phase-02-auth/TD-08)_ — phase-02-auth/TD-08 says throttler scoped to auth; code registers it globally. Global throttler kept; TD-14 controller override applied; Revision appended to phase-02-auth/TD-08.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 pending — Message Queue Technology. Decision filled with the research recommendation.
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 pending — Object Storage Client Library. Decision filled with the research recommendation.
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 pending — Bucket and Object Key Layout. Decision filled with the research recommendation.
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 pending — Large File Upload Protocol. Decision filled with the research recommendation.
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 pending — Upload Limits and Part Sizing Policy. Decision filled with the research recommendation.
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 pending — Draft Pre-registration and Upload Session State. Decision filled with the research recommendation.
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 pending — Video Worker Runtime. Decision filled with the research recommendation.
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 pending — Metadata Extraction and Thumbnail Generation. Decision filled with the research recommendation.
- **OQ-9** _(resolved_by phase-03-videos/TD-09)_ — TD-09 pending — Unique Video URL Identifier. Decision filled with the research recommendation.
- **OQ-10** _(resolved_by phase-03-videos/TD-10)_ — TD-10 pending — Streaming and Download Delivery. Decision filled with the research recommendation.
- **OQ-11** _(resolved_by phase-03-videos/TD-11)_ — TD-11 pending — Video Status Lifecycle and Processing Failure Policy. Decision filled with the research recommendation.
- **OQ-12** _(resolved_by phase-03-videos/TD-12)_ — TD-12 pending — Job Publication Consistency. Decision filled with the research recommendation.
- **OQ-13** _(resolved_by phase-03-videos/TD-13)_ — TD-13 pending — Access Policy for Video Endpoints in Phase 03. Decision filled with the research recommendation.
- **OQ-14** _(resolved_by phase-03-videos/TD-14)_ — TD-14 pending — Rate Limiting on Video Endpoints. Decision filled with the research recommendation.
- **OQ-15** _(resolved_by phase-03-videos/TD-15)_ — TD-15 pending — Object Storage and Queue Strategy in Tests. Decision filled with the research recommendation.
