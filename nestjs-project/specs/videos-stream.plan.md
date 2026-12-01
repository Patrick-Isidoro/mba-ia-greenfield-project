---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.13
target_file: nestjs-project/test/videos-read.e2e-spec.ts
---

# GET /videos/{public_id} + /stream + /download Test Plan

## Application Overview

`GET /videos/{public_id}` é a URL única do vídeo e devolve seus dados ao dono. `/stream` e `/download` respondem `302` para uma URL pré-assinada do object storage, que atende `Range` com `206 Partial Content` (reprodução sem download completo) ou entrega o arquivo original como anexo (phase-03-videos/TD-10). Só vídeos `ready` são entregues; só o dono acessa.

## Test Scenarios

### 1. GET /videos/{public_id}

**Setup:** `beforeEach` — `cleanAllTables(dataSource)` + `throttlerStorage.storage.clear()`; `beforeAll` — `AppModule` com pipes/filtros globais; dois usuários confirmados e autenticados; vídeo do primeiro usuário com a fixture MP4 enviada ao bucket em `videos/{id}/source`, thumbnail em `videos/{id}/thumbnail.jpg` e linha em `ready` (duração e metadados preenchidos); um segundo vídeo em `processing`.

#### 1.1. returns-owner-video-details

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. GET /videos/{public_id} do vídeo `ready` com o token do dono
    - expect: status 200 com `public_id`, `status: "ready"`, `size_bytes`, `duration_seconds`, `metadata.width` e `thumbnail_url` não nulo
    - expect: GET em `thumbnail_url` responde 200 com `content-type: image/jpeg`

#### 1.2. hides-video-from-other-users

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. GET /videos/{public_id} com o token do segundo usuário
    - expect: status 404 com `error: "VIDEO_NOT_FOUND"`

#### 1.3. requires-authentication

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. GET /videos/{public_id} sem header `Authorization`
    - expect: status 401

### 2. GET /videos/{public_id}/stream e /download

**Setup:** mesmo do grupo 1.

#### 2.1. stream-redirects-to-range-capable-url

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. GET /videos/{public_id}/stream do vídeo `ready` (sem seguir redirect)
    - expect: status 302 com `Location` no host de `S3_PUBLIC_ENDPOINT` e `Cache-Control: no-store`
  2. GET na `Location` com `Range: bytes=0-1023`
    - expect: status 206 com `Content-Range: bytes 0-1023/<size_bytes>` e 1024 bytes no corpo

#### 2.2. download-redirects-to-attachment

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. GET /videos/{public_id}/download do vídeo `ready`
    - expect: status 302
  2. GET na `Location`
    - expect: status 200 com `Content-Disposition: attachment; filename="<original_filename>"` e corpo do tamanho de `size_bytes`

#### 2.3. stream-rejects-video-not-ready

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-01T01:09:26Z

**Steps:**
  1. GET /videos/{public_id}/stream do vídeo em `processing`
    - expect: status 409 com `error: "VIDEO_NOT_READY"`
