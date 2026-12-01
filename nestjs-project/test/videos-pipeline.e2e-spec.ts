import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { putToPresignedUrl } from '../src/test/presigned-upload';
import { createTwoPartVideoFixture } from '../src/test/video-fixture';
import { WorkerModule } from '../src/worker.module';
import {
  createE2eApp,
  E2eContext,
  registerConfirmedUser,
} from './helpers/video-e2e';

const sha256 = (data: Buffer) =>
  createHash('sha256').update(data).digest('hex');

interface StartedUpload {
  public_id: string;
  upload: {
    part_size_bytes: number;
    part_count: number;
    parts: { part_number: number; url: string }[];
  };
}

/**
 * SI-03.14 — the whole phase in one flow: HTTP API (AppModule) + video worker
 * (WorkerModule, in-process on the test queue prefix) + MinIO + Redis + FFmpeg.
 */
describe('videos-pipeline', () => {
  let ctx: E2eContext;
  let worker: TestingModule;
  let token: string;
  let file: Buffer;

  beforeAll(async () => {
    ctx = await createE2eApp();
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
    file = await readFile(await createTwoPartVideoFixture());
  }, 90000);

  afterAll(async () => {
    await worker.close();
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    ctx.throttlerStorage.storage.clear();
    token = await registerConfirmedUser(ctx, 'pipeline@example.com');
  });

  const http = () => request(ctx.app.getHttpServer());
  const auth = () => `Bearer ${token}`;

  async function uploadAndComplete(filename: string): Promise<string> {
    const started = (
      await http()
        .post('/videos')
        .set('Authorization', auth())
        .send({ filename, size_bytes: file.length, content_type: 'video/mp4' })
        .expect(201)
    ).body as StartedUpload;

    const { part_size_bytes: partSize, parts } = started.upload;
    for (const part of parts) {
      const start = (part.part_number - 1) * partSize;
      const res = await putToPresignedUrl(
        part.url,
        file.subarray(start, start + partSize),
      );
      expect(res.status).toBe(200);
    }

    await http()
      .post(`/videos/${started.public_id}/upload/complete`)
      .set('Authorization', auth())
      .expect(202);
    return started.public_id;
  }

  async function waitUntilSettled(publicId: string): Promise<{
    status: string;
    duration_seconds: number | null;
    thumbnail_url: string | null;
    processing_error: string | null;
  }> {
    const deadline = Date.now() + 60000;
    for (;;) {
      const res = await http()
        .get(`/videos/${publicId}`)
        .set('Authorization', auth())
        .expect(200);
      if (res.body.status === 'ready' || res.body.status === 'failed') {
        return res.body;
      }
      if (Date.now() > deadline) {
        throw new Error(`video ${publicId} still ${res.body.status}`);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  it('uploads in two parts, processes automatically and streams/downloads the result', async () => {
    expect(file.length).toBeGreaterThan(5 * 1024 * 1024);
    expect(file.length).toBeLessThanOrEqual(10 * 1024 * 1024);

    const publicId = await uploadAndComplete('pipeline.mp4');
    const video = await waitUntilSettled(publicId);

    // Automatic processing: duration, metadata and thumbnail, no extra call.
    expect(video.processing_error).toBeNull();
    expect(video.status).toBe('ready');
    expect(video.duration_seconds).toBeCloseTo(2, 0);
    const thumb = await fetch(video.thumbnail_url!);
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get('content-type')).toBe('image/jpeg');

    // Streaming: a partial range is served without downloading the file.
    const stream = await http()
      .get(`/videos/${publicId}/stream`)
      .set('Authorization', auth())
      .expect(302);
    const partial = await fetch(stream.headers.location, {
      headers: { Range: 'bytes=0-65535' },
    });
    expect(partial.status).toBe(206);
    expect((await partial.arrayBuffer()).byteLength).toBe(65536);

    // Download: the original file, byte for byte.
    const download = await http()
      .get(`/videos/${publicId}/download`)
      .set('Authorization', auth())
      .expect(302);
    const downloaded = Buffer.from(
      await (await fetch(download.headers.location)).arrayBuffer(),
    );
    expect(downloaded.length).toBe(file.length);
    expect(sha256(downloaded)).toBe(sha256(file));
  }, 120000);

  it('gives every uploaded video its own unique URL', async () => {
    const first = await uploadAndComplete('first.mp4');
    const second = await uploadAndComplete('second.mp4');

    expect(first).not.toBe(second);
    await http()
      .get(`/videos/${first}`)
      .set('Authorization', auth())
      .expect(200);
    await http()
      .get(`/videos/${second}`)
      .set('Authorization', auth())
      .expect(200);
  }, 120000);
});
