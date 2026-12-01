---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: nestjs-project/test/videos-upload.e2e-spec.ts
---

# GET /videos/{public_id}/upload + POST /videos/{public_id}/upload/complete Test Plan

## Application Overview

`GET /videos/{public_id}/upload` permite retomar um upload interrompido: lista as partes já recebidas pelo storage e devolve URLs novas apenas para as faltantes. `POST /videos/{public_id}/upload/complete` fecha o multipart, muda o vídeo para `processing` e publica o job `process-video` (idempotente por `jobId`). Só o dono acessa; os demais recebem `404 VIDEO_NOT_FOUND`.

## Test Scenarios

### 1. GET /videos/{public_id}/upload

**Setup:** `beforeEach` — `cleanAllTables(dataSource)`, `throttlerStorage.storage.clear()` e `queue.obliterate({ force: true })` na fila `video-processing` (prefixo de teste); `beforeAll` — `AppModule` com pipes/filtros globais; dois usuários confirmados e autenticados; vídeo de 2 partes criado via `POST /videos` pelo primeiro usuário (fixture com mais de 5 MiB, `UPLOAD_PART_SIZE_BYTES=5242880`).

#### 1.1. lists-uploaded-and-missing-parts

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. PUT da parte 1 na URL devolvida pelo POST /videos
    - expect: storage responde 200 com `ETag`
  2. GET /videos/{public_id}/upload com o token do dono
    - expect: status 200 com `status: "draft"`
    - expect: `upload.uploaded_parts` = `[{ part_number: 1, size_bytes: 5242880 }]`
    - expect: `upload.parts` contém apenas `part_number: 2`

#### 1.2. hides-video-from-other-users

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. GET /videos/{public_id}/upload com o token do segundo usuário
    - expect: status 404 com `error: "VIDEO_NOT_FOUND"`

### 2. POST /videos/{public_id}/upload/complete

**Setup:** mesmo do grupo 1.

#### 2.1. completes-upload-and-enqueues-processing

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. PUT das partes 1 e 2 nas URLs devolvidas
  2. POST /videos/{public_id}/upload/complete com o token do dono
    - expect: status 202 com `{ public_id, status: "processing" }`
    - expect: vídeo em `processing` com `upload_id` nulo no banco
    - expect: job com `id = video.id`, nome `process-video` e `data = { videoId }` na fila `video-processing`

#### 2.2. rejects-incomplete-upload

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. PUT somente da parte 1
  2. POST /videos/{public_id}/upload/complete
    - expect: status 409 com `error: "UPLOAD_INCOMPLETE"`
    - expect: vídeo continua `draft`

#### 2.3. complete-is-idempotent

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. PUT das 2 partes e POST /videos/{public_id}/upload/complete
    - expect: status 202
  2. POST /videos/{public_id}/upload/complete de novo
    - expect: status 202 com `status: "processing"`
    - expect: a fila contém um único job para o vídeo

#### 2.4. resume-after-completion-is-rejected

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. Concluir o upload (PUT das 2 partes + POST complete)
  2. GET /videos/{public_id}/upload
    - expect: status 409 com `error: "UPLOAD_NOT_IN_PROGRESS"`
