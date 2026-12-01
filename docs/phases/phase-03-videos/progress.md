# phase-03-videos — Progress

**Status:** completed
**SIs:** 15/15 completed

### SI-03.1 — Remediação da base herdada: lint, teste de migrations e Jest que não encerra
- **Status:** completed
- **Tests:** 144/144 unit+integration (src/database/migrations.integration-spec.ts 2/2), 52/52 e2e; npm run lint exit 0 (0 errors, 38 warnings); tsc exit 0
- **Observations:** 
  - Lint: código de produção corrigido de verdade (`channels.service.ts` sem `as any`; `create-test-data-source.ts` sem `Function`); em testes, removidos imports/variáveis sem uso e mocks `async` sem `await`, e `src/test/mailpit.ts` ganhou tipos.
  - Lint: as regras `no-unsafe-*` e `unbound-method` ficaram desligadas só para `*.spec.ts`/`*.integration-spec.ts`/`*.e2e-spec.ts` em `eslint.config.mjs` — disparavam por tipagem das libs (`res.body` do supertest e `expect.any()` são `any`; `expect(mock.fn)` é o idioma do Jest). Produção mantém o conjunto completo.
  - Jest que não encerrava: a causa era o próprio `migrations.integration-spec.ts`. O `afterAll` falhava em `runMigrations` (enum já existente), `dataSource.destroy()` não rodava e a conexão com o Postgres ficava aberta. O `--detectOpenHandles` apontava `CustomGC` do `@css-inline` (falso positivo). Corrigido dropando os tipos enum gerenciados; os DROP também passaram a ser sequenciais (eliminam o aviso de `client.query()` concorrente do pg).
  - Ambiente local: `.env` sem `MAIL_FROM` (o valor com `<>` do `.env.example` quebra o Compose, como o CLAUDE.md já alerta) e override local de porta do Mailpit (1025 ocupada no host) via `compose.local.yaml` fora do git.

### SI-03.2 — Infraestrutura: Redis, MinIO, FFmpeg e configuração da fase
- **Status:** completed
- **Tests:** 10/10 (src/config/env.validation.integration-spec.ts); regressão: 150/150 unit+integration, 52/52 e2e
- **Observations:** 
  - MinIO: `minio/minio` não existe mais no Docker Hub (e `quay.io/minio` exige login); usado `cgr.dev/chainguard/minio` (RELEASE.2026-11-23, build do fonte oficial) + `cgr.dev/chainguard/minio-client` para o `minio-init`. A imagem do servidor traz `mc`, usado no healthcheck `mc ready local`.
  - `ioredis` instalado como `^5` (peer opcional da BullMQ 6 aceita `>=5`; é a major que o `@nestjs/bullmq` usa em seus tipos).
  - `setup-test-env.ts` entrou em `setupFiles` dos dois configs do Jest; no e2e o `rootDir` é `test/`, então o caminho é `<rootDir>/../src/test/setup-test-env.ts`.
  - Docker Desktop caiu durante o primeiro build da imagem com FFmpeg (comando interrompido); reiniciado com `docker desktop start` e o build refeito com sucesso.

### SI-03.3 — StorageModule: cliente S3 e URLs pré-assinadas
- **Status:** completed
- **Tests:** 9/9 (storage.module.spec.ts 1, storage.service.integration-spec.ts 8 — MinIO real)
- **Observations:** 
  - Os dois `S3Client` usam `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'`: o default instalado (`WHEN_SUPPORTED`, conferido nos tipos de `@aws-sdk/checksums` — o Context7 não retornou trecho para essa opção) adiciona checksum CRC32 às requisições, e clientes HTTP simples (browser, FFmpeg) não enviam esse header nas URLs pré-assinadas.
  - `Content-Disposition` do download usa `filename="<ascii>"` + `filename*=UTF-8''<encoded>` (RFC 5987), para nomes com acento chegarem intactos.
  - Helper `src/test/presigned-upload.ts` (PUT de parte como um browser faria) criado para reuso nos SIs seguintes; `fetch` do Node 25 não aceita `Buffer` no tipo `BodyInit`, por isso envia `Uint8Array`.

### SI-03.4 — Entidade Video e migration CreateVideos
- **Status:** completed
- **Tests:** 11/11 (video.entity.integration-spec.ts 7, migrations.integration-spec.ts 3, videos.module.spec.ts 1); regressão: 168/168 unit+integration, 52/52 e2e
- **Observations:** 
  - Migration gerada pelo CLI (`1796088631399-CreateVideos.ts`), formatada pelo Prettier; `migration:revert` remove tabela e enum e `migration:run` reaplica, conferidos no banco.
  - Com o lado inverso `Channel.videos`, toda DataSource de teste que tem `Channel` precisa de `Video`. As 10 cópias locais de `ALL_ENTITIES` nos testes herdados foram trocadas por uma lista única em `src/test/test-entities.ts`.
  - Teste de migrations: agora cobre 3 migrations e ganhou um caso de revert para `videos` (tabela + enum) além do de tokens.

### SI-03.5 — Pré-cadastro do rascunho e início do upload multipart
- **Status:** completed
- **Tests:** SI: 15 novos (videos.service.spec.ts 8, videos.service.integration-spec.ts 4, public-id.util.spec.ts 2, video-title.util.spec.ts 5 — total no escopo src/videos + src/channels: 54/54); regressão completa verde
- **Observations:** 
  - Detecção de unique violation do Postgres extraída de `channels.service.ts` para `src/common/database/pg-errors.ts` e reutilizada no `VideosService` (mesma regra, sem duplicação).
  - Derivação do título isolada em `src/videos/video-title.util.ts` (com spec próprio), para manter o service enxuto; o plano previa só o util do `public_id`.
  - O retry de colisão de `public_id` roda fora de transação (um `save` por tentativa), então a regra de SAVEPOINT de `typeorm-queries.md` não se aplica.
  - Correção de resíduo do SI-03.4: import `Channel` sem uso em `channels.module.spec.ts` e linhas em branco duplas (Prettier) nos specs que passaram a usar `ALL_ENTITIES`.

### SI-03.6 — Endpoint POST /videos
- **Status:** completed
- **Tests:** 6/6 e2e (test/videos-create.e2e-spec.ts, gerado da spec videos-create.plan.md); regressão: 189/189 unit+integration, 58/58 e2e (após correção do script, ver observação)
- **Observations:** 
  - Helper `test/helpers/video-e2e.ts` (app com pipe/filtros do `main.ts` + usuário real: cadastro e login pela API, confirmação marcada no banco) criado para os e2e de vídeo dos SIs seguintes.
  - Mapeamento domínio → contrato snake_case em `src/videos/videos.mapper.ts`, para o controller ficar só com delegação.
  - Correção pós-commit: o primeiro commit do SI foi feito com a regressão e2e vermelha (4 falhas). Causa: o script `test:e2e` não tinha `--runInBand` (o `nestjs-project/CLAUDE.md` diz que já estava configurado) e, com a segunda suíte e2e que usa o banco, `cleanAllTables` passou a concorrer entre workers. Script corrigido para `jest --config ./test/jest-e2e.json --runInBand`; 58/58 depois disso.

### SI-03.7 — Retomada e conclusão do upload com enfileiramento do processamento
- **Status:** completed
- **Tests:** SI: videos.service.spec.ts + videos.service.integration-spec.ts (escopo src/videos 45/45, Redis/MinIO/Postgres reais); regressão: 207/207 unit+integration, 58/58 e2e, lint exit 0
- **Observations:** 
  - `@nestjs/bullmq` trocado de `^12.0.2` (plano/library-refs) para `^11.0.5`: a linha 12 é ESM-only (`"type": "module"`, acompanha o NestJS 12) e o Jest deste projeto CommonJS falha com `SyntaxError: Unexpected token 'export'`. A 11.0.5 é CommonJS e já aceita `bullmq ^6`. `library-refs.md` corrigido com a justificativa.
  - Transição `draft → processing` é um `UPDATE ... WHERE id AND status = 'draft'`; se outra conclusão concorrente vencer (`affected = 0`), a chamada reentra no caminho idempotente de `processing`.
  - DTOs de resposta de status/conclusão: reaproveitam `VideoUploadResponseDto`/`UploadSessionDto` do SI-03.6 (com `uploaded_parts` opcional); a resposta 202 da conclusão ganha DTO próprio no SI-03.8, junto com o controller.

### SI-03.8 — Endpoints GET /videos/{public_id}/upload e POST /videos/{public_id}/upload/complete
- **Status:** completed
- **Tests:** 6/6 e2e (test/videos-upload.e2e-spec.ts, gerado da spec videos-upload-complete.plan.md); regressão: 207/207 unit+integration, 64/64 e2e, lint exit 0
- **Observations:** 
  - Respostas seguem o contrato à risca: retomada = `{ id, public_id, status, upload }` (`UploadStatusResponseDto`, sem `title`), conclusão = `{ id, public_id, status }` (`VideoStatusResponseDto`).

### SI-03.9 — FfmpegService: ffprobe e extração de frame
- **Status:** completed
- **Tests:** 12/12 (probe.util.spec.ts 8, ffmpeg.service.integration-spec.ts 4 — FFmpeg 5.1.9 real); regressão: 219/219 unit+integration, lint exit 0 (SI sem mudança em código usado pelos e2e)
- **Observations:** 
  - `parseProbe` ignora streams de vídeo com `disposition.attached_pic` (capa embutida em arquivos de áudio), para áudio com capa não passar como vídeo.
  - Exceções do worker (`InvalidMediaException`, `MediaToolException`) estendem `Error`, não `DomainException`: nunca chegam à camada HTTP; o processor as converte no resultado do job.
  - Constantes de execução (timeout de 10 min por execução, largura 1280, posição de 10%) em `video-processing.constants.ts`.

### SI-03.10 — VideoProcessingService: metadados, thumbnail e transição para ready
- **Status:** completed
- **Tests:** SI: video-processing.service.spec.ts 8, video-processing.service.integration-spec.ts 4, videos.service.integration-spec.ts +3 (escopo src/video-processing + src/videos: 71/71); regressão: 233/233 unit+integration, 64/64 e2e, lint exit 0
- **Observations:** 
  - `markReady`/`markFailed` devolvem `boolean` (se a transição condicional aplicou), para o worker saber quando uma entrega duplicada não teve efeito.
  - `processing_error` truncado em 1000 caracteres no `markFailed`.
  - A URL interna que o FFmpeg usa para ler a fonte tem o TTL de `STREAM_URL_EXPIRATION_SECONDS` (1h por padrão), o mesmo teto do timeout por execução (10 min) com folga.

### SI-03.11 — Worker: processor BullMQ, WorkerModule, entrypoint e serviço no Compose
- **Status:** completed
- **Tests:** 5/5 (video-processing.processor.integration-spec.ts 3, worker.module.integration-spec.ts 2 — Redis/Postgres/MinIO/FFmpeg reais); regressão: 238/238 unit+integration, 64/64 e2e, lint exit 0
- **Observations:** 
  - `video-worker` sobe no Compose (`npm run start:worker:dev`) e loga `Video worker consuming queue "video-processing"`. O `nestjs-api` continua sem iniciar servidor (regra do CLAUDE.md).
  - Config, TypeORM e BullMQ raiz extraídos para `src/root-modules.ts`, usado pelo `AppModule` e pelo `WorkerModule` (sem duplicar a validação de ambiente). O `AppModule` só mudou de forma.
  - `WorkerModule` importa o `UsersModule`: sem ele o TypeORM quebra ao montar os metadados (`Channel.user` aponta para `User`, que só o `UsersModule` registra).
  - Semântica de `attemptsMade` na BullMQ 6 confirmada no teste: vale 0 durante a 1ª tentativa e termina em 3 com `attempts: 3`; `markFailed` roda uma única vez, na última. Com `UnrecoverableError`, o job termina com `attemptsMade = 1`.
  - Primeira versão do spec do `WorkerModule` travou o Jest: asserção feita logo após `init()` (o worker conecta de forma assíncrona) e `module.close()` não rodava após a falha. Corrigido com `worker.waitUntilReady()` e `close` em `finally`.

### SI-03.12 — Leitura, streaming e download no VideosService
- **Status:** completed
- **Tests:** SI: videos.service.spec.ts +8, videos.service.integration-spec.ts +4 (escopo src/videos 60/60, MinIO real); regressão: 250/250 unit+integration, 64/64 e2e, lint exit 0
- **Observations:** 
  - Thumbnail, stream e download usam o mesmo TTL (`STREAM_URL_EXPIRATION_SECONDS`) e o cliente público (`S3_PUBLIC_ENDPOINT`).

### SI-03.13 — Endpoints GET /videos/{public_id}, /stream e /download
- **Status:** completed
- **Tests:** 6/6 e2e (test/videos-read.e2e-spec.ts, gerado da spec videos-stream.plan.md); regressão: 250/250 unit+integration, 70/70 e2e, lint exit 0
- **Observations:** 
  - `/stream` e `/download` usam `@Redirect()` com URL dinâmica (302) + `@Header('Cache-Control', 'no-store')`; o e2e segue o `Location` até o MinIO e confirma 206 com `Content-Range` e o anexo com o nome original.

### SI-03.14 — Pipeline ponta a ponta: upload → processamento → streaming
- **Status:** completed
- **Tests:** 2/2 e2e (test/videos-pipeline.e2e-spec.ts — API HTTP + WorkerModule in-process + MinIO + Redis + FFmpeg); regressão: 250/250 unit+integration, 72/72 e2e, lint exit 0
- **Observations:** 
  - Fixture nova `createTwoPartVideoFixture` (2 s de ruído 640x360, ~9,5 MB) para o upload ter exatamente 2 partes de 5 MiB; a fixture 320x240 tem poucos KB e caberia em 1 parte.
  - O worker do teste roda in-process com o prefixo `streamtube-test`; o `video-worker` do Compose (prefixo `streamtube`) é exercitado no smoke da verificação final.

### SI-03.15 — Documentação: OpenAPI, guia de testes e CLAUDE.md
- **Status:** completed
- **Tests:** 11/11 (src/openapi-export.integration-spec.ts, +2 casos de vídeo); verificação final: 252/252 unit+integration, 72/72 e2e, tsc exit 0, lint exit 0 (0 erros, 42 warnings), build exit 0 (dist/main.js + dist/worker.js)
- **Observations:** 
  - `openapi.json` regenerado com as 6 rotas `/videos`; o diff só acrescenta linhas. O `src/metadata.ts` é um stub (no caminho `tsc` o plugin injeta metadados nas classes), então não há o que regenerar.
  - Follow-up fora de escopo (pré-existente): `npm run openapi:export` roda via `ts-node` sem o plugin do Swagger, então os DTOs de request saem com `properties: {}` — já era assim nos 6 DTOs da Fase 02; o `InitiateUploadDto` herda a mesma limitação. Os DTOs de resposta de vídeo usam `@ApiProperty` explícito e saem completos.
  - Guia de testes atualizado (resolução do ICC-1): seções Object Storage (MinIO real), Message Queue (BullMQ/Redis com prefixo de teste) e FFmpeg em `references/external-systems.md`, além do checklist do `SKILL.md` e de `artifacts/services.md`. Como o `SKILL.md` é fonte rastreada no `context.md`, um `/plan-validate 03` futuro vai pedir para regenerar o contexto, o que é esperado após a fase.
  - CLAUDE.md raiz: fila = BullMQ/Redis, papéis de storage e worker, exceção do `S3_PUBLIC_ENDPOINT` na regra de Docker Networking; corrigidas duas afirmações já falsas antes da fase ("módulo de comments" e "next-frontend not yet initialized"). `nestjs-project/CLAUDE.md`: serviços do Compose, comandos do worker e seção de vídeos (módulos, endpoints, fluxo, variáveis, infraestrutura de teste). Os 17 caminhos citados foram conferidos por script.
  - `api.http`: fluxo de vídeo (início, retomada, conclusão, consulta, stream, download).
  - Smoke do `video-worker` do Compose (prefixo `streamtube`, fora dos testes): vídeo `processing` gravado no banco + fonte no MinIO + job publicado → o container processou e deixou `ready` (4 s, 640x360 h264, 25 fps, thumbnail). Dados do smoke removidos depois.
  - Follow-up fora de escopo (pré-existente): a FK `channels.user_id → users` não tem `ON DELETE CASCADE`, então remover um usuário exige remover o canal antes.
