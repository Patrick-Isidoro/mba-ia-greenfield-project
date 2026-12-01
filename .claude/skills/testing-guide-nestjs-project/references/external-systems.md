> Part of the `testing-guide-nestjs-project` skill (see `../SKILL.md`).

# External System Strategies

How each external system is handled in tests. These strategies were confirmed with the team.

---

## PostgreSQL — Real (Docker)

**Strategy:** Real database via the Docker `db` service (already in `compose.yaml`).

**Connection config for tests:**
```typescript
{
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_DATABASE ?? 'streamtube',
  synchronize: true, // auto-create tables in test setup
}
```

**Test isolation:**
- Use `dataSource.query('DELETE FROM "table_name"')` to clean tables between tests
- Do NOT use `repository.delete({})` — throws `Empty criteria(s) are not allowed`
- Alternative: `repository.clear()` (truncates the table)
- For complex foreign key chains, delete in reverse dependency order or use `TRUNCATE ... CASCADE`
- Use `beforeEach` for cleanup to ensure each test starts with a clean state

**Entity setup:**
- Use `synchronize: true` in test DataSource to auto-create tables from entities
- For integration tests, import only the entities needed by the test — not all entities
- For E2E tests, import `AppModule` which includes all entities via their domain modules

---

## Object Storage — MinIO (Real, Docker)

**Strategy:** Real S3-compatible storage — the `minio` service in `compose.yaml` (S3 in production). Decided in phase-03-videos/TD-15: presigned multipart uploads, Range requests (206) and download dispositions only exist in a real S3 server, so a local filesystem adapter or an S3 client mock would leave the core of the storage contract untested.

**Setup:**
- `minio` + one-shot `minio-init` (creates the `streamtube` bucket) start with `docker compose up -d`.
- `src/test/setup-test-env.ts` (Jest `setupFiles`) sets `S3_PUBLIC_ENDPOINT` to the internal endpoint — the test "client" runs inside the Compose network — and `UPLOAD_PART_SIZE_BYTES` to the S3 minimum (5 MiB), so real multipart uploads run with small files.
- Use unique keys per test (`videos/{uuid}/...` or `test/storage/{uuid}/...`); there is no bucket cleanup between tests.
- Act like a browser when exercising presigned URLs: `putToPresignedUrl()` (`src/test/presigned-upload.ts`) and plain `fetch` for GET/Range.

**Integration test pattern:**
```typescript
const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
const [part] = await storage.presignUploadParts(key, uploadId, [1], 600);
expect((await putToPresignedUrl(part.url, chunk)).status).toBe(200);

const url = await storage.presignGetObject(key, { expiresIn: 600, audience: 'public' });
const res = await fetch(url, { headers: { Range: 'bytes=0-1023' } });
expect(res.status).toBe(206);
```

**Unit tests** keep mocking `StorageService` (branch logic only).

---

## Message Queue — BullMQ on Redis (Real, Docker)

**Strategy:** Real Redis (`redis` service) with BullMQ (phase-03-videos/TD-01). Tests use the BullMQ prefix `streamtube-test` (set by `src/test/setup-test-env.ts`), so the Compose `video-worker` (prefix `streamtube`) never consumes test jobs and test workers never consume development jobs.

**Patterns:**
- Producer tests: register `BullModule.forRoot({ connection, prefix })` + `registerQueue`, get the queue with `getQueueToken('video-processing')`, call `queue.obliterate({ force: true })` in `beforeEach`, assert `queue.getJob(videoId)` (job id = video id).
- Consumer tests: compile `WorkerModule` and call `module.init()` to start the worker in-process; publish real jobs with short backoff and poll `job.getState()` until `completed`/`failed`. Always `module.close()` (in `finally` when asserting right after `init()`) — open queue/worker connections keep Jest alive.

```typescript
const module = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
await module.init();
const queue = module.get<Queue>(getQueueToken('video-processing'));
await queue.add('process-video', { videoId }, { jobId: videoId, attempts: 3, backoff: { type: 'fixed', delay: 50 } });
```

---

## Media processing — FFmpeg (Real, in the container)

**Strategy:** The `nestjs-api` image ships Debian's `ffmpeg`/`ffprobe`. Fixtures are generated on demand with lavfi sources in `src/test/video-fixture.ts` (`createVideoFixture`, `createTwoPartVideoFixture`, `createAudioOnlyFixture`, `createNotMediaFixture`) — no binary files in the repository.

---

## Email — Mailpit (Real SMTP Capture)

**Strategy:** Mailpit — a local SMTP server that captures all emails for inspection via its API. No emails are actually delivered.

**Setup:**
- Add Mailpit to `compose.yaml`:
```yaml
mailpit:
  image: axllent/mailpit
  ports:
    - "1025:1025"   # SMTP
    - "8025:8025"   # Web UI / API
```

**NestJS configuration:**
```typescript
// In mail module or config
{
  transport: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 1025),
  },
}
```

**Integration test:**
```typescript
describe('MailService (integration)', () => {
  beforeEach(async () => {
    // Clear all captured emails via Mailpit API
    await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
  });

  it('should send confirmation email', async () => {
    await mailService.sendConfirmation('user@test.com', 'token-123');

    // Query Mailpit API for captured emails
    const response = await fetch('http://localhost:8025/api/v1/messages');
    const data = await response.json();

    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].To[0].Address).toBe('user@test.com');
    expect(data.messages[0].Subject).toContain('confirm');
  });
});
```

**Key points:**
- Mailpit captures ALL emails — no mocking, no side effects
- Use Mailpit's REST API (`http://localhost:8025/api/v1/messages`) to inspect sent emails
- Clear captured emails in `beforeEach` to ensure test isolation
- Web UI at `http://localhost:8025` for manual debugging
- Tests the full SMTP transport path — if the SMTP config is wrong, the test fails
