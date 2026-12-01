---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: nestjs-project/test/videos-create.e2e-spec.ts
---

# POST /videos Test Plan

## Application Overview

`POST /videos` inicia o upload de um vídeo: pré-cadastra o vídeo como rascunho no canal do usuário autenticado, abre um upload multipart no object storage e devolve uma URL `PUT` pré-assinada por parte. Os bytes do arquivo nunca passam pela API (phase-03-videos/TD-04). O limite é 10 GiB (`UPLOAD_MAX_SIZE_BYTES`) e o controller tem throttle próprio de 60 req/min.

## Test Scenarios

### 1. POST /videos

**Setup:** `beforeEach` — `cleanAllTables(dataSource)` + `throttlerStorage.storage.clear()`; `beforeAll` — `Test.createTestingModule({ imports: [AppModule] })` com `ValidationPipe` e filtros globais reproduzidos de `main.ts`; usuário cadastrado, confirmado e autenticado (access token).

#### 1.1. creates-draft-with-part-urls

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. POST /videos com `{ filename: "clip.mp4", size_bytes: 12582912, content_type: "video/mp4" }` e Bearer token
    - expect: status 201
    - expect: `public_id` com 11 caracteres `[A-Za-z0-9_-]`, `status: "draft"`, `title: "clip"`
    - expect: `upload.part_count` = `ceil(12582912 / upload.part_size_bytes)` e `upload.parts` com o mesmo número de itens, `part_number` de 1 a N
    - expect: linha em `videos` com `status = 'draft'` e `upload_id` preenchido

#### 1.2. accepts-ten-gibibytes

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. POST /videos com `size_bytes: 10737418240`, `content_type: "video/mp4"`
    - expect: status 201
    - expect: `upload.part_count` = `ceil(10737418240 / upload.part_size_bytes)` e uma URL por parte

#### 1.3. rejects-file-above-limit

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. POST /videos com `size_bytes: 10737418241`
    - expect: status 413 com `{ statusCode: 413, error: "VIDEO_FILE_TOO_LARGE" }`
    - expect: nenhuma linha criada em `videos`

#### 1.4. rejects-invalid-body

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. POST /videos com `content_type: "image/png"`
    - expect: status 400 com `error: "VALIDATION_ERROR"`
  2. POST /videos com body válido + propriedade desconhecida `foo: "bar"`
    - expect: status 400 com `error: "VALIDATION_ERROR"`

#### 1.5. requires-authentication

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. POST /videos com body válido e sem header `Authorization`
    - expect: status 401

#### 1.6. controller-throttle-above-global-limit

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. Enviar 11 requisições POST /videos válidas em sequência com o mesmo token
    - expect: nenhuma resposta com status 429 (todas 201)
