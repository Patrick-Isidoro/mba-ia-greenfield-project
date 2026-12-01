---
libs:
  "bullmq":
    version: "^6.7.10"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-11-30T21:57:54-03:00"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-11-30T21:57:54-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1181.0"
    context7_id: "/websites/aws_amazon_awsjavascriptsdk_v3"
    fetched_at: "2026-11-30T21:57:54-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1181.0"
    context7_id: "/websites/aws_amazon_sdk-for-javascript_v3_developer-guide"
    fetched_at: "2026-11-30T21:57:54-03:00"
  "ffmpeg":
    version: "5.1.x (Debian bookworm package `ffmpeg`, provides `ffprobe`)"
    context7_id: "/websites/ffmpeg_documentation"
    fetched_at: "2026-11-30T21:57:54-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-30 21:53:02.913342215 -0300"
---

# phase-03-videos — Library References

Distilled from Context7 (HTTP API, same index as the `context7` MCP) for the surfaces this phase uses. Versions are the npm `latest` on 2026-11-30, checked against the installed stack (`@nestjs/core` 11, Node 25, TypeScript 5.7).

### bullmq

- **Version / install:** `bullmq@^6.7.10`. In BullMQ 6 the Redis client is an **optional peer dependency** (`ioredis`, `redis` and `pg` are all optional peers) — install `ioredis` explicitly (`ioredis@^5 || ^6`), otherwise the Redis backend has no client.
- **Retries:** `queue.add(name, data, { attempts: 3, backoff: { type: 'exponential', delay: 5000 } })`. Without `attempts` a failed job is not retried; without `backoff` retries are immediate.
- **Stop retrying:** `throw new UnrecoverableError('reason')` inside the processor moves the job to *failed* immediately, ignoring `attempts` (used for invalid media — TD-11).
- **Dedupe by id:** jobs added with an identical `jobId` are ignored while the first one exists ("only adds the first one"). Caveat from the docs: if `removeOnComplete` / `removeOnFail` removes the job, a new job with the same id **can** be added again — keep finished jobs long enough to cover client retries of `complete` (TD-12).
- **Connections:** Workers need `maxRetriesPerRequest: null` on a shared ioredis instance; each worker opens an extra blocking connection internally.
- **Shutdown:** `await worker.close()` waits for active jobs (graceful); queues and connections must be closed too (relevant for Jest open handles).
- **Final failure detection:** in the processor, `job.attemptsMade` (0-based before the current attempt) vs `job.opts.attempts` tells whether the current attempt is the last one — used to set `status = failed` only on the final attempt.

### @nestjs/bullmq

- **Version:** `@nestjs/bullmq@^11.0.5` (CommonJS; peers `bullmq ^3–^6`, `@nestjs/common|core ^10–^11`). **Correction 2026-12-01 (SI-03.7):** the first pin was `^12.0.2`, but the 12.x line is ESM-only (`"type": "module"`, it tracks NestJS 12) and cannot be loaded by Jest in this CommonJS NestJS 11 project (`SyntaxError: Unexpected token 'export'`). 11.0.5 is the latest CommonJS release and already accepts `bullmq ^6`.
- **Root connection:** `BullModule.forRootAsync({ inject: [queueConfig.KEY], useFactory: (cfg) => ({ connection: { host: cfg.host, port: cfg.port } }) })` — follows the `registerAs` + `ConfigType` convention.
- **Queue registration:** `BullModule.registerQueue({ name: 'video-processing' })` in the owning module; producer injects `@InjectQueue('video-processing') private readonly queue: Queue` (type from `bullmq`).
- **Consumer:** `@Processor('video-processing') class VideoProcessingProcessor extends WorkerHost { async process(job: Job<...>) {...} }`; lifecycle events via `@OnWorkerEvent('failed')`. Registering the processor as a provider is what starts the Worker — so it must only be provided in the worker's module, never in the API's (TD-07).
- **Testing:** `getQueueToken('video-processing')` resolves the `Queue` from a testing module to inspect jobs (`queue.getJob(id)`, `queue.getJobs(['waiting'])`) and to `obliterate({ force: true })` between suites.

### @aws-sdk/client-s3

- **Version:** `@aws-sdk/client-s3@^3.1181.0`.
- **MinIO client config:** `new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })` — path-style is required for MinIO (`http://minio:9000/<bucket>/<key>`).
- **Multipart commands (TD-04):** `CreateMultipartUploadCommand({ Bucket, Key, ContentType })` → `{ UploadId }`; `UploadPartCommand({ Bucket, Key, UploadId, PartNumber })` (presigned, executed by the client); `ListPartsCommand({ Bucket, Key, UploadId })` → `Parts[{ PartNumber, ETag, Size }]` (resume + completion source of truth); `CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: [{ PartNumber, ETag }] } })`; `AbortMultipartUploadCommand({ Bucket, Key, UploadId })` (compensation).
- **Object commands:** `HeadObjectCommand` → `ContentLength`, `ContentType`, `ETag`, `AcceptRanges: "bytes"` (size check at completion); `GetObjectCommand({ Bucket, Key, ResponseContentDisposition })` (presigned stream/download); `PutObjectCommand({ Bucket, Key, Body, ContentType })` (thumbnail upload by the worker).
- **Limits (S3 API):** single `PUT` ≤ 5 GiB; multipart ≤ 10,000 parts, each part 5 MiB–5 GiB except the last.

### @aws-sdk/s3-request-presigner

- **Version:** `@aws-sdk/s3-request-presigner@^3.1181.0` (released in lockstep with `client-s3`; keep both on the same version).
- **API:** `getSignedUrl(client, command, { expiresIn: seconds })` works for any command — `UploadPartCommand` (part URLs), `GetObjectCommand` (stream/download). SigV4 maximum `expiresIn` is 7 days.
- **Host in signature:** the URL is signed for the `endpoint` of the client passed in. Client-facing URLs must therefore be signed with a client built on `S3_PUBLIC_ENDPOINT` (TD-02 revision); server-side calls use the client on `S3_ENDPOINT`. Signing does not perform a network call, so the public client never needs to reach the storage from inside the container.

### ffmpeg

- **Version / install:** Debian bookworm package `ffmpeg` 5.1.x (`apt-get install -y ffmpeg`), which ships both `ffmpeg` and `ffprobe`. No npm wrapper (`fluent-ffmpeg` is deprecated on npm).
- **Metadata (TD-08):** `ffprobe -v error -print_format json -show_format -show_streams <input>` → `format.duration` (string seconds), `format.size`, `format.bit_rate`, `format.format_name`; per stream `codec_type`, `codec_name`, `width`, `height`, `avg_frame_rate`. Inputs may be HTTP(S) URLs (FFmpeg's `http` protocol seeks with range requests).
- **Thumbnail (TD-08):** `ffmpeg -v error -ss <seconds> -i <input> -frames:v 1 -vf scale=1280:-2 -y <out>.jpg` — `-ss` before `-i` seeks on input (fast), `-frames:v 1` writes a single frame, `scale=W:-2` keeps aspect ratio with an even height.
- **Test fixtures:** `ffmpeg -f lavfi -i testsrc=duration=2:size=320x240:rate=25 -f lavfi -i sine=duration=2 -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac <out>.mp4` generates a small valid video inside the container (TD-15).
