---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-11-30 21:53:02.962155690 -0300"
  docs/phases/phase-03-videos/library-refs.md: "2026-11-30 21:58:20.776959662 -0300"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30 21:53:02.913342215 -0300"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-11-30 21:04:07.881459772 -0300"
  docs/project-plan.md: "2026-11-30 21:03:45.331068263 -0300"
  docs/phases/phase-01-configuracao-base/context.md: "2026-11-30 21:04:07.882860582 -0300"
  docs/phases/phase-02-auth/context.md: "2026-11-30 21:04:07.883561700 -0300"
  docs/phases/phase-02-auth-frontend/context.md: "2026-11-30 21:04:07.882910213 -0300"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-11-30 21:03:45.270294693 -0300"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o upload de vídeos de até 10GB direto para o object storage sem travar a API, com pré-cadastro automático do vídeo como rascunho, processamento automático em segundo plano (fila + worker FFmpeg) que extrai duração/metadados e gera a thumbnail, URL única por vídeo, reprodução via streaming e download — com storage, fila e worker reais subindo no Docker Compose.

---

## Step Implementations

### SI-03.1 — Remediação da base herdada: lint, teste de migrations e Jest que não encerra

**Description:** Deixa a base herdada da Fase 02 verde nos quatro critérios da Definition of Done antes de somar código novo — resolve DG-1 e DG-2 da validação.

**Technical actions:**

1. Eliminar os 150 erros de `npm run lint` dos arquivos herdados (`test/auth.e2e-spec.ts`, `src/auth/auth.service.spec.ts`, `src/mail/mail.service.integration-spec.ts`, `src/channels/channels.service.spec.ts`, `src/auth/auth.service.integration-spec.ts`, `src/common/filters/*.spec.ts`, `src/channels/channels.service.ts`, …) tipando corpos de resposta e mocks, sem mudar asserções nem comportamento; regras que conflitam com idiomas do Jest (ex.: `unbound-method` em `expect(mock.method)`) recebem override restrito a arquivos de teste em `eslint.config.mjs`
2. `src/database/migrations.integration-spec.ts` — dropar também os tipos enum gerenciados (`DROP TYPE IF EXISTS ... CASCADE`) antes de reaplicar as migrations, para o teste passar em banco já migrado
3. Diagnosticar e eliminar o handle aberto que impede o Jest de encerrar após `npm test` (teardown das suítes afetadas); `--forceExit` não conta como correção

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Migrations herdadas | Integration: apply/revert em banco já migrado | `src/database/migrations.integration-spec.ts` |
| Suíte herdada completa | Unit + Integration + E2E: regressão sem mudança de asserções | `npm test -- --runInBand`, `npm run test:e2e` |

**Dependencies:** none

**Acceptance criteria:**

- `npm run lint` sai com código 0
- `npm test -- --runInBand` num banco já migrado termina com 144/144 testes passando e o processo encerra sozinho
- `npm run test:e2e` segue com 52/52 testes passando
- `npx tsc --noEmit` segue com código 0

---

### SI-03.2 — Infraestrutura: Redis, MinIO, FFmpeg e configuração da fase

**Description:** Sobe os serviços novos no Docker Compose e cria os namespaces de configuração e as variáveis de ambiente que todos os SIs seguintes consomem.

**Technical actions:**

1. `compose.yaml` — serviços `redis` (`redis:7-alpine`, healthcheck `redis-cli ping`, porta 6379), `minio` (`cgr.dev/chainguard/minio` — build da Chainguard a partir do fonte oficial, porque `minio/minio` foi retirado do Docker Hub; `server /data --console-address :9001`, portas 9000/9001, volume `minio-data`, healthcheck `mc ready local` via `MC_HOST_local`) e `minio-init` (`cgr.dev/chainguard/minio-client`, `mb --ignore-existing local/streamtube`, executa uma vez após `minio` saudável); `nestjs-api` passa a depender de `redis` e de `minio-init` concluído (per `phase-03-videos/TD-01`, `phase-03-videos/TD-03`)
2. `Dockerfile.dev` — instalar `ffmpeg` (pacote Debian bookworm 5.1.x, inclui `ffprobe`) (per `phase-03-videos/TD-08`)
3. Instalar `bullmq@^6.7.10`, `@nestjs/bullmq@^12.0.2`, `ioredis` (peer opcional na BullMQ 6, per library-refs), `@aws-sdk/client-s3@^3.1181.0` e `@aws-sdk/s3-request-presigner@^3.1181.0`
4. Criar `src/config/storage.config.ts` (`registerAs('storage')`: `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`), `src/config/queue.config.ts` (`REDIS_HOST`, `REDIS_PORT`, `QUEUE_PREFIX`) e `src/config/video.config.ts` (`UPLOAD_MAX_SIZE_BYTES`, `UPLOAD_PART_SIZE_BYTES`, `UPLOAD_URL_EXPIRATION_SECONDS`, `STREAM_URL_EXPIRATION_SECONDS`, `VIDEO_PROCESSING_ATTEMPTS`, `VIDEO_PROCESSING_BACKOFF_MS`); estender `env.validation.ts` (credenciais S3 obrigatórias; `UPLOAD_PART_SIZE_BYTES` ≥ 5242880), `.env.example` e o `load` do `ConfigModule` (per `phase-03-videos/TD-02` + Revision, `phase-03-videos/TD-05`)
5. Criar `src/test/setup-test-env.ts` (em `setupFiles` do Jest unit/integration e e2e, depois de `dotenv/config`) que fixa `QUEUE_PREFIX=streamtube-test`, `S3_PUBLIC_ENDPOINT=$S3_ENDPOINT` (o "cliente" dos testes roda na rede do Compose) e `UPLOAD_PART_SIZE_BYTES=5242880` (per `phase-03-videos/TD-15`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: chaves novas obrigatórias, defaults e mínimo de 5 MiB por parte | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — a suíte precisa estar verde para medir regressões

**Acceptance criteria:**

- `docker compose up -d` deixa `db`, `mailpit`, `redis` e `minio` saudáveis, e `minio-init` termina com código 0 com o bucket `streamtube` criado
- `docker compose exec nestjs-api ffprobe -version` responde com a versão do FFmpeg
- Bootstrap sem `S3_ACCESS_KEY_ID` falha na validação de ambiente
- `UPLOAD_PART_SIZE_BYTES=1048576` falha na validação de ambiente
- Sem `UPLOAD_MAX_SIZE_BYTES` no ambiente, o limite efetivo é 10737418240 bytes

---

### SI-03.3 — StorageModule: cliente S3 e URLs pré-assinadas

**Description:** Encapsula o object storage S3-compatível num módulo próprio, usado pela API (orquestração do upload, URLs de leitura) e pelo worker (fonte e thumbnail).

**Technical actions:**

1. Criar `src/storage/storage.constants.ts` e `src/storage/storage.module.ts` — dois `S3Client` (`forcePathStyle: true`, credenciais de `storageConfig`): o interno em `S3_ENDPOINT` para chamadas servidor→storage e o público em `S3_PUBLIC_ENDPOINT` apenas para assinar URLs entregues ao cliente; exporta `StorageService` (per `phase-03-videos/TD-02` + Revision)
2. Criar `src/storage/storage.service.ts` — multipart: `createMultipartUpload(key, contentType)`, `presignUploadParts(key, uploadId, partNumbers, expiresIn)`, `listParts(key, uploadId)` (paginado por `PartNumberMarker`), `completeMultipartUpload(key, uploadId, parts)` e `abortMultipartUpload(key, uploadId)` (per `phase-03-videos/TD-04`)
3. `StorageService` — objetos: `headObject(key)` (`null` quando o objeto não existe), `putObject(key, body, contentType)` e `presignGetObject(key, { expiresIn, audience: 'public' | 'internal', downloadFilename? })`, com `ResponseContentDisposition: attachment; filename="..."` quando há `downloadFilename` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-10`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageModule` | Unit: compilação com `forRootAsync`/factories de config | `src/storage/storage.module.spec.ts` |
| `StorageService` | Integration (MinIO real): multipart via URLs pré-assinadas (PUT por `fetch`) → `listParts` → `complete` → `headObject`; `abort`; `putObject`; GET pré-assinado com `Range`; download com `Content-Disposition` | `src/storage/storage.service.integration-spec.ts` |

**Dependencies:** SI-03.2 — MinIO, bucket e `storageConfig`

**Acceptance criteria:**

- Um upload multipart de 2 partes (5 MiB + restante) enviado pelas URLs pré-assinadas gera um objeto cujo tamanho é a soma das partes
- `listParts` devolve exatamente as partes enviadas, com `ETag` e tamanho
- `GET` na URL pré-assinada com `Range: bytes=0-1023` responde `206` com `Content-Range: bytes 0-1023/<total>`
- A URL de download responde com `Content-Disposition: attachment; filename="<nome informado>"`
- `headObject` de uma chave inexistente devolve `null`
- URLs com `audience: 'public'` usam o host de `S3_PUBLIC_ENDPOINT`; com `audience: 'internal'`, o de `S3_ENDPOINT`

---

### SI-03.4 — Entidade Video e migration CreateVideos

**Description:** Cria a tabela de vídeos ligada ao canal, com o ciclo de status e as chaves de storage do Data Model.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` — `@Entity('videos')` com as colunas e índices do Data Model (`size_bytes` bigint com transformer para `number`, enum `videos_status_enum`, `@ManyToOne(() => Channel, (channel) => channel.videos, { onDelete: 'CASCADE' })` + `@JoinColumn({ name: 'channel_id' })`) e `src/videos/videos.constants.ts` (`VIDEO_STATUS`, `ACCEPTED_VIDEO_CONTENT_TYPES`, `VIDEO_PROCESSING_QUEUE = 'video-processing'`, `PROCESS_VIDEO_JOB = 'process-video'`, chaves de storage) (per `phase-03-videos/TD-03`, `phase-03-videos/TD-09`, `phase-03-videos/TD-11`)
2. `Channel` — lado inverso `@OneToMany(() => Video, (video) => video.channel) videos` (sem coluna nova em `channels`)
3. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e registrá-lo no `AppModule`
4. Gerar `npm run migration:generate -- src/database/migrations/CreateVideos` e revisar o SQL (enum, FK com cascade, unique de `public_id`, índice de `channel_id`)
5. `src/database/migrations.integration-spec.ts` passa a cobrir as 3 migrations (tabela `videos` e tipo `videos_status_enum` gerenciados); `cleanAllTables` em `src/test/create-test-data-source.ts` limpa `videos` antes de `channels`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unique de `public_id`, default `draft`, enum rejeita valor inválido, `size_bytes` de 10 GiB lido como `number`, cascade ao remover o canal, `metadata` jsonb | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: aplica 3 migrations criando `videos`; revert remove `videos` e o enum | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: compilação com `TypeOrmModule.forFeature` | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.1 — teste de migrations corrigido

**Acceptance criteria:**

- `npm run migration:run` cria `videos` com todas as colunas, o tipo `videos_status_enum`, a FK `channel_id → channels.id ON DELETE CASCADE`, unique em `public_id` e índice em `channel_id`
- Inserir dois vídeos com o mesmo `public_id` falha com violação de unique
- Um vídeo novo tem `status = 'draft'`; um status fora do enum é rejeitado pelo banco
- `size_bytes = 10737418240` é persistido e lido como o número `10737418240`
- Remover um canal remove os vídeos dele
- `npm run migration:revert` remove a tabela `videos` e o tipo `videos_status_enum`

---

### SI-03.5 — Pré-cadastro do rascunho e início do upload multipart

**Description:** Implementa no `VideosService` a criação do vídeo como rascunho no momento em que o upload começa, já com o multipart aberto no storage e as URLs das partes geradas.

**Technical actions:**

1. `ChannelsService.findByUserId(userId): Promise<Channel | null>` — a consulta de canal continua no `ChannelsModule`
2. Criar `src/videos/public-id.util.ts` — `generatePublicId()` = `randomBytes(8).toString('base64url')` (11 caracteres) (per `phase-03-videos/TD-09`) e `src/videos/exceptions/video.exceptions.ts` com as exceções do Error Catalog
3. Criar `src/videos/videos.service.ts` — `initiateUpload(userId, dto)`: resolve o canal (`CHANNEL_NOT_FOUND`), exige `size_bytes ≤ uploadMaxSizeBytes` (`VIDEO_FILE_TOO_LARGE`), deriva o título (opcional → nome do arquivo sem extensão, truncado em 100; per `phase-03-videos/TD-06` Revision), calcula `part_count = ceil(size_bytes / part_size_bytes)`, gera `id` e `source_key = videos/{id}/source`, chama `createMultipartUpload` e insere o vídeo `draft` com `upload_id` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`, `phase-03-videos/TD-06`)
4. No mesmo fluxo: colisão de `public_id` (unique violation) regenera o id até 5 tentativas; falha definitiva no insert chama `abortMultipartUpload` e relança (compensação, per `phase-03-videos/TD-06`); o retorno traz o vídeo + `presignUploadParts` de `1..part_count` com `expires_at`
5. Criar `src/videos/dto/initiate-upload.dto.ts` (`filename`, `size_bytes`, `content_type`, `title?` conforme Validation Rules) e importar `ChannelsModule` e `StorageModule` no `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generatePublicId` | Unit: 11 caracteres base64url, valores distintos | `src/videos/public-id.util.spec.ts` |
| `VideosService.initiateUpload` | Unit: limite de tamanho, fallback/truncamento de título, `part_count`, retry de colisão de `public_id`, abort na falha do insert (mocks de repo/storage) | `src/videos/videos.service.spec.ts` |
| `VideosService.initiateUpload` | Integration (DB + MinIO): rascunho persistido com `upload_id` e URLs `PUT` aceitas pelo storage | `src/videos/videos.service.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration: canal do usuário / `null` | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — `StorageService`; SI-03.4 — entidade `Video`

**Acceptance criteria:**

- Iniciar o upload de um arquivo de 150 MiB com partes de 64 MiB persiste um vídeo `draft` com `part_count = 3` e `upload_id` preenchido, e devolve 3 URLs `PUT`
- Sem `title`, `filename = "Minhas Férias.final.mp4"` gera o título `"Minhas Férias.final"`
- `size_bytes` igual a `UPLOAD_MAX_SIZE_BYTES + 1` lança `VIDEO_FILE_TOO_LARGE` sem criar vídeo nem multipart
- Falha ao inserir o vídeo aborta o multipart criado — nenhum upload pendente fica no storage
- Dois vídeos criados recebem `public_id`s distintos de 11 caracteres

---

### SI-03.6 — Endpoint POST /videos

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-create.plan.md`
**Authorization:** Authenticated (vídeo criado no canal do usuário autenticado)

**Description:** Expõe o início do upload (pré-cadastro do rascunho + URLs das partes) no novo `VideosController`.

**Technical actions:**

1. Criar `src/videos/videos.controller.ts` — `@Controller('videos')` com `@Throttle({ default: { limit: 60, ttl: 60000 } })` (per `phase-03-videos/TD-14`) e `@Post()` que delega a `videosService.initiateUpload(user.sub, dto)` via `@CurrentUser()`, respondendo `201` (per `### API Contracts` → POST /videos)
2. Criar os DTOs de resposta (`src/videos/dto/initiate-upload-response.dto.ts`) com decorators do Swagger, `@ApiBearerAuth('access-token')` e erros referenciando `ApiErrorEnvelope` (per `openapi-docs-nestjs/TD-01`)
3. Registrar `VideosController` no `VideosModule`

**Tests:** _(empty — controller is covered by E2E only; scenarios live in the Test Specs file)_

**Dependencies:** SI-03.5 — `VideosService.initiateUpload`

**Acceptance criteria:**

- `POST /videos` com body válido retorna `201` com `id`, `public_id` de 11 caracteres, `status: "draft"` e `upload.parts` com `upload.part_count` URLs
- `POST /videos` com `size_bytes: 10737418240` (10 GiB) retorna `201`
- `POST /videos` com `size_bytes: 10737418241` retorna `413` com `error: "VIDEO_FILE_TOO_LARGE"`
- `POST /videos` com `content_type: "image/png"` ou com propriedade desconhecida retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` sem token retorna `401`
- 11 requisições seguidas a `POST /videos` no mesmo minuto não recebem `429` (limite do controller é 60/min, não os 10/min herdados)

---

### SI-03.7 — Retomada e conclusão do upload com enfileiramento do processamento

**Description:** Permite retomar um upload interrompido e, ao concluí-lo, muda o vídeo para `processing` e publica o job de processamento na fila.

**Technical actions:**

1. Registrar `BullModule.forRootAsync` no `AppModule` (`queueConfig`: `connection: { host, port }`, `prefix`) e `BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE })` no `VideosModule` (per `phase-03-videos/TD-01`)
2. `VideosService.getUploadStatus(userId, publicId)` — vídeo do canal do usuário (`VIDEO_NOT_FOUND` caso contrário), exige `draft` (`UPLOAD_NOT_IN_PROGRESS`), `listParts` → `uploaded_parts` + URLs novas somente para as partes faltantes (per `phase-03-videos/TD-04`)
3. `VideosService.completeUpload(userId, publicId)` — `processing` → apenas reenfileira (idempotente); `ready`/`failed` → `UPLOAD_NOT_IN_PROGRESS`; `draft` → `listParts` exige `1..part_count` e soma de bytes = `size_bytes` (`UPLOAD_INCOMPLETE`), `completeMultipartUpload`, `headObject` confere o tamanho e `UPDATE videos SET status = 'processing', upload_id = NULL WHERE id = :id AND status = 'draft'` (per `phase-03-videos/TD-11`)
4. Só depois do commit: `queue.add(PROCESS_VIDEO_JOB, { videoId }, { jobId: videoId, attempts, backoff: { type: 'exponential', delay }, removeOnComplete: { age: 86400 }, removeOnFail: { age: 604800 } })` (per `### Events/Messages` e `phase-03-videos/TD-12`)
5. Criar os DTOs de resposta de status/conclusão em `src/videos/dto/`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getUploadStatus` / `completeUpload` | Unit: ramos por status, parte faltante, soma divergente, idempotência em `processing` (mocks de repo/storage/queue) | `src/videos/videos.service.spec.ts` |
| `VideosService.completeUpload` | Integration (DB + MinIO + Redis): upload real de 2 partes → conclusão → `processing`, `upload_id` nulo, job `process-video` com `jobId` = id; 2ª chamada não duplica o job | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — vídeo `draft` com multipart aberto

**Acceptance criteria:**

- Com apenas a parte 1 de 2 enviada, `getUploadStatus` lista a parte 1 em `uploaded_parts` e devolve URL só para a parte 2
- `completeUpload` com parte faltante lança `UPLOAD_INCOMPLETE` e o vídeo continua `draft`, com o upload ainda retomável
- `completeUpload` com todas as partes deixa o vídeo em `processing` com `upload_id` nulo e cria na fila `video-processing` um job `process-video` com `jobId = video.id` e payload `{ videoId }`
- Repetir `completeUpload` com o vídeo em `processing` não cria um segundo job
- `completeUpload` em vídeo `ready` lança `UPLOAD_NOT_IN_PROGRESS`
- `getUploadStatus`/`completeUpload` sobre vídeo de outro canal lançam `VIDEO_NOT_FOUND`

---

### SI-03.8 — Endpoints GET /videos/{public_id}/upload e POST /videos/{public_id}/upload/complete

**Route:** POST /videos/:publicId/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Owner only (não dono → `404 VIDEO_NOT_FOUND`)

**Description:** Expõe a retomada (`GET .../upload`) e a conclusão (`POST .../upload/complete`) do upload no `VideosController`.

**Technical actions:**

1. `@Get(':publicId/upload')` → `videosService.getUploadStatus(user.sub, publicId)` com `200` (per `### API Contracts` → GET /videos/{public_id}/upload)
2. `@Post(':publicId/upload/complete')` com `@HttpCode(HttpStatus.ACCEPTED)` → `videosService.completeUpload(user.sub, publicId)` (per `### API Contracts` → POST /videos/{public_id}/upload/complete)
3. Decorators do Swagger com respostas `200`/`202` e erros `404`/`409` via `ApiErrorEnvelope`

**Tests:** _(empty — controller is covered by E2E only; scenarios live in the Test Specs file)_

**Dependencies:** SI-03.6 — `VideosController`; SI-03.7 — serviços de retomada/conclusão

**Acceptance criteria:**

- `GET /videos/{public_id}/upload` do dono com o vídeo em `draft` retorna `200` com `uploaded_parts` e as URLs das partes faltantes
- `GET /videos/{public_id}/upload` com token de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `POST /videos/{public_id}/upload/complete` após enviar todas as partes retorna `202` com `status: "processing"`
- `POST /videos/{public_id}/upload/complete` com parte faltante retorna `409` com `error: "UPLOAD_INCOMPLETE"`
- Repetir `POST /videos/{public_id}/upload/complete` retorna `202` novamente
- `GET /videos/{public_id}/upload` depois da conclusão retorna `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`

---

### SI-03.9 — FfmpegService: ffprobe e extração de frame

**Description:** Encapsula a execução do `ffprobe`/`ffmpeg` do sistema e a interpretação dos metadados, base do processamento do worker.

**Technical actions:**

1. Criar `src/video-processing/ffmpeg.service.ts` — `probe(input)` executa `ffprobe -v error -print_format json -show_format -show_streams <input>` via `child_process.spawn` (sem shell) com timeout, e `extractFrame(input, atSeconds, outputPath)` executa `ffmpeg -v error -ss <t> -i <input> -frames:v 1 -vf scale=1280:-2 -y <out>` (per `phase-03-videos/TD-08`)
2. Criar `src/video-processing/probe.util.ts` — `parseProbe(raw)` → `{ durationSeconds, metadata }` com as chaves do Data Model (`width`, `height`, `video_codec`, `audio_codec`, `format_name`, `bit_rate`, `frame_rate`); sem stream de vídeo ou sem duração → `InvalidMediaException`; `thumbnailTimestamp(duration)` = 10% da duração (0 abaixo de 1 s)
3. Criar `src/video-processing/exceptions/media.exceptions.ts` — `InvalidMediaException` (mídia inválida, definitiva) e `MediaToolException` (exit code ≠ 0 ou timeout, recuperável)
4. Criar `src/test/video-fixture.ts` — gera um MP4 pequeno (testsrc + sine, 2 s, 320x240, h264/aac) e um arquivo só de áudio com `ffmpeg -f lavfi` no diretório temporário (per `phase-03-videos/TD-15`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `parseProbe` / `thumbnailTimestamp` | Unit: mapeamento de campos, áudio ausente, sem stream de vídeo, duração ausente, timestamp | `src/video-processing/probe.util.spec.ts` |
| `FfmpegService` | Integration (FFmpeg real): probe da fixture; extração de frame em JPEG; arquivo inválido → `MediaToolException` | `src/video-processing/ffmpeg.service.integration-spec.ts` |

**Dependencies:** SI-03.2 — FFmpeg no container

**Acceptance criteria:**

- `parseProbe(probe(fixture))` retorna `durationSeconds` ≈ 2 e `metadata` com `width: 320`, `height: 240`, `video_codec: "h264"`, `audio_codec: "aac"`
- `extractFrame` gera um JPEG de 1280 px de largura
- `probe` de um arquivo que não é mídia rejeita com `MediaToolException`
- `parseProbe` de um arquivo só com áudio lança `InvalidMediaException`
- `thumbnailTimestamp(120)` = 12 e `thumbnailTimestamp(0.5)` = 0

---

### SI-03.10 — VideoProcessingService: metadados, thumbnail e transição para ready

**Description:** Implementa o processamento de um vídeo: lê a fonte no storage, extrai duração e metadados, gera a thumbnail e marca o vídeo como pronto.

**Technical actions:**

1. `VideosService` — `findForProcessing(videoId)`, `markReady(videoId, { durationSeconds, metadata, thumbnailKey })` e `markFailed(videoId, message)`, ambos condicionais (`WHERE status = 'processing'`); `VideosModule` passa a exportar `VideosService` — as transições de status ficam no domínio de vídeos (per `phase-03-videos/TD-11`)
2. Criar `src/video-processing/video-processing.service.ts` — `process(videoId)`: ignora vídeo ausente ou fora de `processing` (entrega at-least-once), gera URL `GET` pré-assinada **interna** do `source_key`, `probe` → `parseProbe`, `extractFrame` em arquivo temporário no `thumbnailTimestamp`, `putObject` em `videos/{id}/thumbnail.jpg` (`image/jpeg`) e `markReady`; o arquivo temporário é removido em `finally` (per `phase-03-videos/TD-08`)
3. Criar `src/video-processing/video-processing.module.ts` — importa `VideosModule` e `StorageModule`; provê `FfmpegService` e `VideoProcessingService`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: ignora vídeo fora de `processing`, ordem probe → frame → upload → `markReady`, limpeza do temporário em erro | `src/video-processing/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration (DB + MinIO + FFmpeg): fixture no bucket → `process` → `ready` com metadados e thumbnail no bucket | `src/video-processing/video-processing.service.integration-spec.ts` |
| `VideosService.markReady` / `markFailed` | Integration: transições condicionais | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — `VideosModule` com a fila; SI-03.9 — `FfmpegService`

**Acceptance criteria:**

- Processar um vídeo `processing` cuja fonte é a fixture deixa `status = 'ready'`, `duration_seconds` ≈ 2, `metadata.width = 320` e `thumbnail_key = videos/{id}/thumbnail.jpg`, com o JPEG presente no bucket
- Processar um vídeo em `draft` ou `ready` não altera a linha
- Uma fonte só com áudio lança `InvalidMediaException` e o vídeo permanece `processing` (a decisão de falha é do processor)
- `markFailed` grava `status = 'failed'` e `processing_error`; `markReady` sobre vídeo fora de `processing` não altera a linha

---

### SI-03.11 — Worker: processor BullMQ, WorkerModule, entrypoint e serviço no Compose

**Description:** Coloca o worker de vídeo de pé como processo/container separado que consome a fila `video-processing` e aplica a política de falha.

**Technical actions:**

1. Criar `src/video-processing/video-processing.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE)` estendendo `WorkerHost`: chama `VideoProcessingService.process`; `InvalidMediaException` → `markFailed` + `throw new UnrecoverableError(...)`; demais erros → `markFailed` só na última tentativa e relança, para a BullMQ aplicar o backoff (per `phase-03-videos/TD-11`)
2. Criar `src/worker.module.ts` — `ConfigModule` (mesmos namespaces e validação da API), `TypeOrmModule.forRootAsync`, `BullModule.forRootAsync`, `VideoProcessingModule` e o provider do processor — o consumidor existe só aqui; a API nunca processa jobs (per `phase-03-videos/TD-07`)
3. Criar `src/worker.ts` — `NestFactory.createApplicationContext(WorkerModule)` com `enableShutdownHooks()`; scripts `start:worker` (`node dist/worker`) e `start:worker:dev` (ts-node) no `package.json`
4. `compose.yaml` — serviço `video-worker` (mesma imagem e volume do `nestjs-api`, `command: npm run start:worker:dev`, `restart: unless-stopped`, depende de `db`, `redis` e `minio-init`) (per `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProcessor` | Integration (Redis + DB + MinIO + FFmpeg): job real consumido por `Worker` in-process → `ready`; fonte só áudio → `failed` sem retry; erro transitório → `failed` só após N tentativas (backoff curto via env) | `src/video-processing/video-processing.processor.integration-spec.ts` |
| `WorkerModule` | Integration: application context sobe sem HTTP e registra o processor; `AppModule` não registra consumidor | `src/worker.module.integration-spec.ts` |

**Dependencies:** SI-03.10 — `VideoProcessingService`

**Acceptance criteria:**

- `docker compose up -d` sobe o `video-worker` junto com a stack e o log mostra o worker conectado à fila `video-processing`
- Um job `process-video` de vídeo válido termina com o vídeo `ready`
- Um job de fonte só com áudio termina com o vídeo `failed`, `processing_error` preenchido e uma única tentativa
- Um erro transitório em todas as tentativas só leva o vídeo a `failed` depois de `VIDEO_PROCESSING_ATTEMPTS` tentativas; antes disso o vídeo segue `processing`
- O contexto da API (`AppModule`) não registra worker para a fila `video-processing`

---

### SI-03.12 — Leitura, streaming e download no VideosService

**Description:** Implementa a consulta do vídeo pelo dono e a emissão das URLs de streaming e download a partir da URL única.

**Technical actions:**

1. `VideosService.getDetails(userId, publicId)` — vídeo do canal do usuário (`VIDEO_NOT_FOUND`), com `thumbnail_url` pré-assinada pública quando há `thumbnail_key` (per `phase-03-videos/TD-13`)
2. `VideosService.getStreamUrl(userId, publicId)` — exige `ready` (`VIDEO_NOT_READY`) e devolve URL `GET` pública do `source_key` com TTL `STREAM_URL_EXPIRATION_SECONDS` (per `phase-03-videos/TD-10`)
3. `VideosService.getDownloadUrl(userId, publicId)` — mesma regra, com `downloadFilename = original_filename` (arquivo original, AMB-3)
4. Criar `src/videos/dto/video-response.dto.ts` e o mapeamento entidade → resposta (snake_case do contrato)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` leitura | Unit: `VIDEO_NOT_READY` para `draft`/`processing`/`failed`, `VIDEO_NOT_FOUND` para outro canal, `thumbnail_url` nulo sem thumbnail | `src/videos/videos.service.spec.ts` |
| `VideosService` leitura | Integration (DB + MinIO): URL de stream aceita `Range` com `206`; URL de download com `Content-Disposition`; `thumbnail_url` acessível | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.10 — `markReady` e thumbnail para cenários `ready`

**Acceptance criteria:**

- A URL de `getStreamUrl` de um vídeo `ready`, chamada com `Range: bytes=0-99`, responde `206` com 100 bytes
- A URL de `getDownloadUrl` responde com `Content-Disposition: attachment; filename="<original_filename>"`
- `getStreamUrl` e `getDownloadUrl` de vídeo em `processing` lançam `VIDEO_NOT_READY`
- `getDetails` de um vídeo `ready` traz `duration_seconds`, `metadata` e `thumbnail_url` que responde `200` com `image/jpeg`; de um vídeo `draft` traz `thumbnail_url: null`

---

### SI-03.13 — Endpoints GET /videos/{public_id}, /stream e /download

**Route:** GET /videos/:publicId/stream
**Test Specs:** see `nestjs-project/specs/videos-stream.plan.md`
**Authorization:** Owner only (não dono → `404 VIDEO_NOT_FOUND`)

**Description:** Expõe a URL única do vídeo e as rotas de streaming e download no `VideosController`.

**Technical actions:**

1. `@Get(':publicId')` → `videosService.getDetails(user.sub, publicId)` com `200` (per `### API Contracts` → GET /videos/{public_id})
2. `@Get(':publicId/stream')` e `@Get(':publicId/download')` → redirecionamento `302` para a URL do service, com `Cache-Control: no-store` (per `### API Contracts` → GET /videos/{public_id}/stream e /download; `phase-03-videos/TD-10`)
3. Decorators do Swagger (`200`/`302`, erros `404`/`409`)

**Tests:** _(empty — controller is covered by E2E only; scenarios live in the Test Specs file)_

**Dependencies:** SI-03.8 — `VideosController` com rotas `:publicId`; SI-03.12 — serviços de leitura

**Acceptance criteria:**

- `GET /videos/{public_id}` do dono retorna `200` com `public_id`, `status`, `size_bytes`, `duration_seconds`, `metadata` e `thumbnail_url`
- `GET /videos/{public_id}` com token de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `GET /videos/{public_id}/stream` de vídeo `ready` retorna `302` com `Location` no host de `S3_PUBLIC_ENDPOINT`; essa URL com `Range: bytes=0-1023` responde `206`
- `GET /videos/{public_id}/download` de vídeo `ready` retorna `302`; a URL responde com `Content-Disposition: attachment`
- `GET /videos/{public_id}/stream` de vídeo em `processing` retorna `409` com `error: "VIDEO_NOT_READY"`
- `GET /videos/{public_id}` sem token retorna `401`

---

### SI-03.14 — Pipeline ponta a ponta: upload → processamento → streaming

**Description:** Prova o fluxo completo da fase num único teste e2e com storage, fila, worker e FFmpeg reais.

**Technical actions:**

1. Criar `test/videos-pipeline.e2e-spec.ts` — sobe o `AppModule` (HTTP) e o `WorkerModule` (application context in-process, prefixo de fila de teste); cadastra, confirma e autentica um usuário; `POST /videos` com a fixture; `PUT` das partes nas URLs; `POST .../upload/complete`; aguarda `ready` por polling em `GET /videos/{public_id}`
2. No mesmo teste, verifica `thumbnail_url`, `/stream` com `Range` → `206` e `/download` → arquivo idêntico ao original (tamanho e SHA-256)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Fluxo upload → processamento → streaming/download | E2E (HTTP + Redis + MinIO + FFmpeg + worker) | `test/videos-pipeline.e2e-spec.ts` |

**Dependencies:** SI-03.11 — worker; SI-03.13 — rotas de leitura

**Acceptance criteria:**

- Um usuário confirmado envia um MP4 em 2 partes, conclui o upload e, sem outra ação, o vídeo chega a `ready` com `duration_seconds` e `thumbnail_url`
- `/stream` do vídeo processado entrega `206` para um range parcial — a reprodução não exige baixar o arquivo inteiro
- `/download` entrega um arquivo com o mesmo tamanho e o mesmo SHA-256 do enviado
- Dois vídeos enviados pelo mesmo usuário recebem `public_id`s e URLs distintos

---

### SI-03.15 — Documentação: OpenAPI, guia de testes e CLAUDE.md

**Description:** Deixa a documentação de IA e de contrato coerente com o código entregue na fase.

**Technical actions:**

1. Regenerar `openapi.json` (e `src/metadata.ts` do plugin do Swagger) com os endpoints de vídeos (per `openapi-docs-nestjs/TD-02`)
2. Atualizar `.claude/skills/testing-guide-nestjs-project/references/external-systems.md` e a linha de storage do checklist do `SKILL.md`: Object Storage = MinIO real (Docker); Message Queue = BullMQ/Redis com prefixo de teste; fixtures de vídeo com FFmpeg (resolve ICC-1, per `phase-03-videos/TD-15`)
3. Atualizar `CLAUDE.md` (raiz) e `nestjs-project/CLAUDE.md`: fila = BullMQ/Redis, serviços novos do Compose, exceção do `S3_PUBLIC_ENDPOINT` na regra de Docker Networking (AMB-4), módulos `videos`/`storage`/`video-processing`, endpoints, worker e comandos; acrescentar o fluxo de vídeo ao `api.http`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `exportSpec` | Integration: documento exportado inclui as rotas `/videos` | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.14 — código final da fase

**Acceptance criteria:**

- `npm run openapi:export` gera um `openapi.json` com os 6 endpoints de vídeos e seus schemas
- Todo arquivo, serviço, comando e variável citado nos CLAUDE.md existe no repositório
- O guia de testes descreve MinIO real para storage e o prefixo de fila de teste

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | Identificador interno |
| public_id | varchar(11) | unique, not null | URL única: 8 bytes aleatórios em base64url (per `phase-03-videos/TD-09`); colisão → regenera e tenta de novo |
| channel_id | uuid | FK → channels.id, not null, `ON DELETE CASCADE` | Dono do vídeo (canal do usuário autenticado) |
| title | varchar(100) | not null | Opcional no request; fallback = nome do arquivo sem extensão, truncado em 100 (per `phase-03-videos/TD-06`, Revision 2026-11-30) |
| original_filename | varchar(255) | not null | Nome enviado pelo cliente; usado no `Content-Disposition` do download |
| content_type | varchar(100) | not null | Um de `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska` (per `phase-03-videos/TD-05`) |
| size_bytes | bigint | not null | Tamanho declarado no início; transformer → `number` (≤ 10 GiB cabe em `Number.MAX_SAFE_INTEGER`) |
| status | enum `videos_status_enum` | not null, default `'draft'` | `'draft' \| 'processing' \| 'ready' \| 'failed'` (per `phase-03-videos/TD-11`) |
| source_key | varchar(255) | not null | `videos/{id}/source` (per `phase-03-videos/TD-03`) |
| upload_id | varchar(255) | nullable | `UploadId` do multipart; preenchido em `draft`, limpo na conclusão (per `phase-03-videos/TD-06`) |
| part_size_bytes | integer | not null | Tamanho de parte vigente no início do upload (per `phase-03-videos/TD-05`) |
| part_count | integer | not null | `ceil(size_bytes / part_size_bytes)` |
| thumbnail_key | varchar(255) | nullable | `videos/{id}/thumbnail.jpg`, preenchido pelo worker |
| duration_seconds | double precision | nullable | `format.duration` do ffprobe (per `phase-03-videos/TD-08`) |
| metadata | jsonb | nullable | `{ width, height, video_codec, audio_codec, format_name, bit_rate, frame_rate }` |
| processing_error | text | nullable | Mensagem da última falha definitiva (per `phase-03-videos/TD-11`) |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** Video → Channel (many-to-one via `channel_id`); Channel → Video (one-to-many, lado inverso `videos`, sem coluna nova em `channels`)
**Indexes:** `(public_id)` — unique; `(channel_id)` — FK lookup

#### Object storage layout (per `phase-03-videos/TD-03`)

| Key | Writer | Reader | Notes |
|-----|--------|--------|-------|
| `videos/{videoId}/source` | Cliente (PUT das partes pré-assinadas) + API (`CompleteMultipartUpload`) | Worker (ffprobe/ffmpeg via URL pré-assinada interna), cliente (stream/download via URL pré-assinada pública) | Bucket privado único `S3_BUCKET` (default `streamtube`) |
| `videos/{videoId}/thumbnail.jpg` | Worker (`PutObject`, `image/jpeg`) | Cliente (URL pré-assinada em `thumbnail_url`) | Sobrescrita idempotente em reprocessamento |

---

### API Contracts

Todos os endpoints exigem `Authorization: Bearer <access_token>` (guard global herdado, `phase-02-auth/TD-02`) e são endereçados pelo `public_id` — a URL única do vídeo é `/videos/{public_id}` (per `phase-03-videos/TD-09`). Vídeo inexistente **ou de outro canal** responde `404 VIDEO_NOT_FOUND` (per `phase-03-videos/TD-13`). Throttle do controller: 60 req/min por IP (per `phase-03-videos/TD-14`). Corpos de erro seguem `{ statusCode, error, message }` (per `phase-02-auth/TD-07`).

#### POST /videos (SI-03.6)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- filename: string, required — 1 a 255 caracteres
- size_bytes: integer, required — ≥ 1; limite superior `UPLOAD_MAX_SIZE_BYTES` (default 10737418240 = 10 GiB) verificado pelo service
- content_type: string, required — um de `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska`
- title: string, optional — 1 a 100 caracteres; ausente → nome do arquivo sem extensão

**Response 201:**
- id: string (uuid)
- public_id: string (11 caracteres base64url)
- title: string
- status: `"draft"`
- upload: object
  - part_size_bytes: integer
  - part_count: integer
  - expires_at: string (ISO-8601) — validade das URLs (`UPLOAD_URL_EXPIRATION_SECONDS`, default 21600)
  - parts: array de `{ part_number: integer, url: string }` — uma URL `PUT` pré-assinada por parte, em ordem (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`)

**Error responses:**
- 400 VALIDATION_ERROR: body inválido (campo ausente, `content_type` fora da lista, `size_bytes` < 1, propriedade desconhecida)
- 401: token ausente ou inválido
- 404 CHANNEL_NOT_FOUND: usuário autenticado sem canal
- 413 VIDEO_FILE_TOO_LARGE: `size_bytes` > `UPLOAD_MAX_SIZE_BYTES`

---

#### GET /videos/{public_id}/upload (SI-03.8)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- id: string (uuid)
- public_id: string
- status: `"draft"`
- upload: object
  - part_size_bytes: integer
  - part_count: integer
  - expires_at: string (ISO-8601)
  - uploaded_parts: array de `{ part_number: integer, size_bytes: integer }` — partes já recebidas pelo storage (`ListParts`)
  - parts: array de `{ part_number: integer, url: string }` — URLs novas **apenas** para as partes faltantes (retomada, per `phase-03-videos/TD-04`)

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 UPLOAD_NOT_IN_PROGRESS: vídeo não está em `draft`

---

#### POST /videos/{public_id}/upload/complete (SI-03.8)

**Request headers:**
- Authorization: Bearer <access_token>

**Request body:** vazio.

**Response 202:**
- id: string (uuid)
- public_id: string
- status: `"processing"`

Idempotente: chamada repetida com o vídeo já em `processing` reenfileira com o mesmo `jobId` (sem job duplicado) e responde `202` (per `phase-03-videos/TD-12`).

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 UPLOAD_INCOMPLETE: falta alguma parte `1..part_count` ou a soma dos bytes recebidos ≠ `size_bytes`
- 409 UPLOAD_NOT_IN_PROGRESS: vídeo em `ready` ou `failed`

---

#### GET /videos/{public_id} (SI-03.13)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- id: string (uuid)
- public_id: string
- title: string
- status: `"draft" | "processing" | "ready" | "failed"`
- original_filename: string
- content_type: string
- size_bytes: integer
- duration_seconds: number | null
- metadata: object | null — `{ width, height, video_codec, audio_codec, format_name, bit_rate, frame_rate }`
- thumbnail_url: string | null — URL `GET` pré-assinada da thumbnail (`STREAM_URL_EXPIRATION_SECONDS`); `null` sem thumbnail
- processing_error: string | null
- created_at: string (ISO-8601)
- updated_at: string (ISO-8601)

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal

---

#### GET /videos/{public_id}/stream (SI-03.13)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 302:** `Location` = URL `GET` pré-assinada do `source_key` (TTL `STREAM_URL_EXPIRATION_SECONDS`, default 3600), assinada no `S3_PUBLIC_ENDPOINT`; `Cache-Control: no-store`. O storage atende `Range` com `206 Partial Content`, `Content-Range` e `Accept-Ranges: bytes` (per `phase-03-videos/TD-10`).

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_READY: status ≠ `ready`

---

#### GET /videos/{public_id}/download (SI-03.13)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 302:** `Location` = URL `GET` pré-assinada do arquivo original com `response-content-disposition=attachment; filename="<original_filename>"`; `Cache-Control: no-store` (per `phase-03-videos/TD-10`; arquivo original conforme AMB-3).

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_READY: status ≠ `ready`

#### Validation Rules — POST /videos

| Field | Rule | Error message |
|-------|------|---------------|
| filename | string não vazia, ≤ 255 | filename must be shorter than or equal to 255 characters |
| size_bytes | inteiro ≥ 1 | size_bytes must not be less than 1 |
| content_type | `@IsIn` da lista de tipos aceitos | content_type must be one of the following values: video/mp4, video/webm, video/quicktime, video/x-matroska |
| title | opcional; string 1–100 | title must be shorter than or equal to 100 characters |

---

### Authorization Matrix

| Endpoint | Public | Authenticated | Owner only | Notes |
|----------|--------|---------------|------------|-------|
| POST /videos | | ✓ | — | Vídeo criado no canal do usuário autenticado (`channel.user_id = sub`) |
| GET /videos/{public_id}/upload | | ✓ | ✓ | Não dono → `404 VIDEO_NOT_FOUND` (sem vazar existência) |
| POST /videos/{public_id}/upload/complete | | ✓ | ✓ | Idem |
| GET /videos/{public_id} | | ✓ | ✓ | Idem |
| GET /videos/{public_id}/stream | | ✓ | ✓ | Idem; acesso público/anônimo fica para Fases 04/05 (per `phase-03-videos/TD-13`) |
| GET /videos/{public_id}/download | | ✓ | ✓ | Idem |

Todas as rotas do `VideosController` usam `@Throttle({ default: { limit: 60, ttl: 60000 } })` sobre o `ThrottlerGuard` global herdado (per `phase-03-videos/TD-14`; Revision 2026-11-30 em `phase-02-auth/TD-08`).

---

### Error Catalog

Formato herdado: `{ statusCode, error, message }` (per `phase-02-auth/TD-07`). Exceções novas estendem `DomainException` e ficam em `src/videos/exceptions/video.exceptions.ts`.

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| CHANNEL_NOT_FOUND | 404 | Channel not found for the authenticated user | POST /videos quando o usuário não tem canal |
| VIDEO_FILE_TOO_LARGE | 413 | Video exceeds the maximum upload size | POST /videos com `size_bytes` > `UPLOAD_MAX_SIZE_BYTES` |
| VIDEO_NOT_FOUND | 404 | Video not found | Qualquer rota `/videos/{public_id}...` com id inexistente ou de outro canal |
| UPLOAD_NOT_IN_PROGRESS | 409 | Video upload is not in progress | GET `/upload` com status ≠ `draft`; POST `/upload/complete` com status `ready` ou `failed` |
| UPLOAD_INCOMPLETE | 409 | Video upload is incomplete | POST `/upload/complete` com parte faltante ou total de bytes ≠ `size_bytes` |
| VIDEO_NOT_READY | 409 | Video is not ready yet | GET `/stream` ou `/download` com status ≠ `ready` |

Erros internos do worker (não HTTP): `InvalidMediaException` (ffprobe sem stream de vídeo ou sem duração → falha definitiva, sem retry) e `MediaToolException` (processo `ffprobe`/`ffmpeg` com exit code ≠ 0 ou timeout → falha recuperável, com retry) (per `phase-03-videos/TD-08`, `phase-03-videos/TD-11`).

---

### Events/Messages

#### process-video (fila `video-processing`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideosService.completeUpload` — após o commit da transição `draft → processing` (per `phase-03-videos/TD-12`)
**Consumer:** `VideoProcessingProcessor` (`@Processor('video-processing')` no container `video-worker`, per `phase-03-videos/TD-07`) → `VideoProcessingService.process(videoId)`
**Trigger:** conclusão do upload multipart (POST `/videos/{public_id}/upload/complete`) e reenvio idempotente quando o vídeo já está em `processing`
**Job options:** `jobId = videoId` (dedupe), `attempts = VIDEO_PROCESSING_ATTEMPTS` (default 3), `backoff = { type: 'exponential', delay: VIDEO_PROCESSING_BACKOFF_MS }` (default 5000), `removeOnComplete = { age: 86400 }`, `removeOnFail = { age: 604800 }` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-11`)
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-01`). O consumer é idempotente: processa só vídeos em `processing`, as chaves de storage são determinísticas (thumbnail sobrescrita) e a transição final é condicional (`WHERE status = 'processing'`).
**Outcome:** sucesso → `status = 'ready'` com `duration_seconds`, `metadata`, `thumbnail_key`; `InvalidMediaException` → `UnrecoverableError` → `status = 'failed'` imediatamente; outro erro → retry; na última tentativa → `status = 'failed'` com `processing_error` (per `phase-03-videos/TD-11`).
**Isolation:** filas usam o prefixo BullMQ `QUEUE_PREFIX` (default `streamtube`); a suíte de testes usa `streamtube-test` para não disputar jobs com o `video-worker` do Compose (per `phase-03-videos/TD-15`).

---

## Dependency Map

```
SI-03.1 (no deps)
├── SI-03.2
│   ├── SI-03.3
│   └── SI-03.9
└── SI-03.4

SI-03.3 + SI-03.4
└── SI-03.5
    ├── SI-03.6
    └── SI-03.7

SI-03.6 + SI-03.7
└── SI-03.8

SI-03.7 + SI-03.9
└── SI-03.10
    ├── SI-03.11
    └── SI-03.12

SI-03.8 + SI-03.12
└── SI-03.13

SI-03.11 + SI-03.13
└── SI-03.14
    └── SI-03.15
```

Linearized implementation order: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11 → SI-03.12 → SI-03.13 → SI-03.14 → SI-03.15

---

## Deliverables

- [ ] SI-03.1 — Base herdada verde: lint sem erros, teste de migrations estável e Jest encerrando sozinho
- [ ] SI-03.2 — Redis, MinIO (+ bucket) e FFmpeg no Compose; namespaces `storage`, `queue`, `video` validados
- [ ] SI-03.3 — `StorageModule` com multipart, URLs pré-assinadas (endpoints interno/público) e Range
- [ ] SI-03.4 — Entidade `Video` ligada ao canal e migration `CreateVideos`
- [ ] SI-03.5 — Pré-cadastro do vídeo como rascunho ao iniciar o upload multipart
- [ ] SI-03.6 — `POST /videos` (upload de até 10 GiB sem passar bytes pela API)
- [ ] SI-03.7 — Retomada e conclusão do upload com enfileiramento idempotente
- [ ] SI-03.8 — `GET /videos/{public_id}/upload` e `POST /videos/{public_id}/upload/complete`
- [ ] SI-03.9 — `FfmpegService` (ffprobe + frame) e fixtures de vídeo
- [ ] SI-03.10 — `VideoProcessingService`: duração, metadados, thumbnail e `ready`
- [ ] SI-03.11 — Worker em container separado consumindo `video-processing` com política de falha
- [ ] SI-03.12 — Leitura, streaming e download no `VideosService`
- [ ] SI-03.13 — `GET /videos/{public_id}`, `/stream` (302 → 206) e `/download`
- [ ] SI-03.14 — Pipeline e2e upload → processamento → streaming/download
- [ ] SI-03.15 — OpenAPI, guia de testes e CLAUDE.md atualizados
- [ ] Phase deliverable — upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando e URLs únicas geradas
- [ ] All SI tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation check passes (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`docker compose exec nestjs-api npm run build`)
