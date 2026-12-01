import request from 'supertest';
import { Video } from '../src/videos/entities/video.entity';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createE2eApp,
  E2eContext,
  registerConfirmedUser,
} from './helpers/video-e2e';

// Spec: nestjs-project/specs/videos-create.plan.md (SI-03.6)
describe('videos-create', () => {
  let ctx: E2eContext;
  let token: string;

  const validBody = {
    filename: 'clip.mp4',
    size_bytes: 12582912,
    content_type: 'video/mp4',
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    ctx.throttlerStorage.storage.clear();
    token = await registerConfirmedUser(ctx, 'uploader@example.com');
  });

  const post = (body: object, auth = true) => {
    const req = request(ctx.app.getHttpServer()).post('/videos');
    return (auth ? req.set('Authorization', `Bearer ${token}`) : req).send(
      body,
    );
  };

  // 1. POST /videos
  it('creates-draft-with-part-urls', async () => {
    const res = await post(validBody).expect(201);

    expect(res.body.public_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(res.body.status).toBe('draft');
    expect(res.body.title).toBe('clip');
    const { upload } = res.body;
    expect(upload.part_count).toBe(
      Math.ceil(validBody.size_bytes / upload.part_size_bytes),
    );
    expect(upload.parts).toHaveLength(upload.part_count);
    expect(
      upload.parts.map((p: { part_number: number }) => p.part_number),
    ).toEqual(Array.from({ length: upload.part_count }, (_, i) => i + 1));
    expect(new Date(upload.expires_at).getTime()).toBeGreaterThan(Date.now());

    const row = await ctx.dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: res.body.id });
    expect(row.status).toBe('draft');
    expect(row.upload_id).toEqual(expect.any(String));
  });

  it('accepts-ten-gibibytes', async () => {
    const size = 10737418240;

    const res = await post({ ...validBody, size_bytes: size }).expect(201);

    expect(res.body.upload.part_count).toBe(
      Math.ceil(size / res.body.upload.part_size_bytes),
    );
    expect(res.body.upload.parts).toHaveLength(res.body.upload.part_count);
  });

  it('rejects-file-above-limit', async () => {
    const res = await post({ ...validBody, size_bytes: 10737418241 }).expect(
      413,
    );

    expect(res.body).toMatchObject({
      statusCode: 413,
      error: 'VIDEO_FILE_TOO_LARGE',
    });
    expect(await ctx.dataSource.getRepository(Video).count()).toBe(0);
  });

  it('rejects-invalid-body', async () => {
    const wrongType = await post({
      ...validBody,
      content_type: 'image/png',
    }).expect(400);
    expect(wrongType.body.error).toBe('VALIDATION_ERROR');

    const unknownProp = await post({ ...validBody, foo: 'bar' }).expect(400);
    expect(unknownProp.body.error).toBe('VALIDATION_ERROR');
  });

  it('requires-authentication', async () => {
    await post(validBody, false).expect(401);
  });

  it('controller-throttle-above-global-limit', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await post(validBody)).status);
    }

    expect(statuses).not.toContain(429);
    expect(statuses.every((s) => s === 201)).toBe(true);
  });
});
