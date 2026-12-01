import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { putToPresignedUrl } from '../src/test/presigned-upload';
import { Video } from '../src/videos/entities/video.entity';
import { VIDEO_PROCESSING_QUEUE } from '../src/videos/videos.constants';
import {
  createE2eApp,
  E2eContext,
  registerConfirmedUser,
} from './helpers/video-e2e';

const PART = 5 * 1024 * 1024; // UPLOAD_PART_SIZE_BYTES in tests

interface StartedUpload {
  id: string;
  public_id: string;
  upload: { parts: { part_number: number; url: string }[] };
}

// Spec: nestjs-project/specs/videos-upload-complete.plan.md (SI-03.8)
describe('videos-upload', () => {
  let ctx: E2eContext;
  let queue: Queue;
  let ownerToken: string;
  let otherToken: string;
  let file: Buffer;
  let started: StartedUpload;

  beforeAll(async () => {
    ctx = await createE2eApp();
    queue = ctx.app.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    ctx.throttlerStorage.storage.clear();
    await queue.obliterate({ force: true });
    ownerToken = await registerConfirmedUser(ctx, 'owner@example.com');
    otherToken = await registerConfirmedUser(ctx, 'other@example.com');

    file = randomBytes(PART + 2048);
    const res = await request(ctx.app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        filename: 'trip.mp4',
        size_bytes: file.length,
        content_type: 'video/mp4',
      })
      .expect(201);
    started = res.body as StartedUpload;
  });

  const http = () => request(ctx.app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;

  async function sendPart(partNumber: number, url?: string): Promise<void> {
    const target =
      url ??
      started.upload.parts.find((p) => p.part_number === partNumber)!.url;
    const chunk = file.subarray((partNumber - 1) * PART, partNumber * PART);
    const res = await putToPresignedUrl(target, chunk);
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).toBeTruthy();
  }

  // 1. GET /videos/{public_id}/upload
  it('lists-uploaded-and-missing-parts', async () => {
    await sendPart(1);

    const res = await http()
      .get(`/videos/${started.public_id}/upload`)
      .set('Authorization', auth(ownerToken))
      .expect(200);

    expect(res.body.status).toBe('draft');
    expect(res.body.upload.uploaded_parts).toEqual([
      { part_number: 1, size_bytes: PART },
    ]);
    expect(
      res.body.upload.parts.map((p: { part_number: number }) => p.part_number),
    ).toEqual([2]);
  });

  it('hides-video-from-other-users', async () => {
    const res = await http()
      .get(`/videos/${started.public_id}/upload`)
      .set('Authorization', auth(otherToken))
      .expect(404);

    expect(res.body.error).toBe('VIDEO_NOT_FOUND');
  });

  // 2. POST /videos/{public_id}/upload/complete
  it('completes-upload-and-enqueues-processing', async () => {
    await sendPart(1);
    await sendPart(2);

    const res = await http()
      .post(`/videos/${started.public_id}/upload/complete`)
      .set('Authorization', auth(ownerToken))
      .expect(202);

    expect(res.body).toEqual({
      id: started.id,
      public_id: started.public_id,
      status: 'processing',
    });
    const row = await ctx.dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: started.id });
    expect(row.status).toBe('processing');
    expect(row.upload_id).toBeNull();
    const job = await queue.getJob(started.id);
    expect(job?.name).toBe('process-video');
    expect(job?.data).toEqual({ videoId: started.id });
  });

  it('rejects-incomplete-upload', async () => {
    await sendPart(1);

    const res = await http()
      .post(`/videos/${started.public_id}/upload/complete`)
      .set('Authorization', auth(ownerToken))
      .expect(409);

    expect(res.body.error).toBe('UPLOAD_INCOMPLETE');
    const row = await ctx.dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: started.id });
    expect(row.status).toBe('draft');
  });

  it('complete-is-idempotent', async () => {
    await sendPart(1);
    await sendPart(2);
    await http()
      .post(`/videos/${started.public_id}/upload/complete`)
      .set('Authorization', auth(ownerToken))
      .expect(202);

    const again = await http()
      .post(`/videos/${started.public_id}/upload/complete`)
      .set('Authorization', auth(ownerToken))
      .expect(202);

    expect(again.body.status).toBe('processing');
    const counts = await queue.getJobCounts('waiting', 'delayed', 'active');
    expect(counts.waiting + counts.delayed + counts.active).toBe(1);
  });

  it('resume-after-completion-is-rejected', async () => {
    await sendPart(1);
    await sendPart(2);
    await http()
      .post(`/videos/${started.public_id}/upload/complete`)
      .set('Authorization', auth(ownerToken))
      .expect(202);

    const res = await http()
      .get(`/videos/${started.public_id}/upload`)
      .set('Authorization', auth(ownerToken))
      .expect(409);

    expect(res.body.error).toBe('UPLOAD_NOT_IN_PROGRESS');
  });
});
