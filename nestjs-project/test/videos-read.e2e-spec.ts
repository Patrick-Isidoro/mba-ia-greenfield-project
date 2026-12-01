import { readFile } from 'node:fs/promises';
import request from 'supertest';
import { Channel } from '../src/channels/entities/channel.entity';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { createVideoFixture } from '../src/test/video-fixture';
import { createVideoRow } from '../src/test/video-test-data';
import { User } from '../src/users/entities/user.entity';
import { Video } from '../src/videos/entities/video.entity';
import {
  createE2eApp,
  E2eContext,
  registerConfirmedUser,
} from './helpers/video-e2e';

// Spec: nestjs-project/specs/videos-stream.plan.md (SI-03.13)
describe('videos-read', () => {
  let ctx: E2eContext;
  let storage: StorageService;
  let ownerToken: string;
  let otherToken: string;
  let ready: Video;
  let processing: Video;
  let source: Buffer;

  beforeAll(async () => {
    ctx = await createE2eApp();
    storage = ctx.app.get(StorageService);
    source = await readFile(await createVideoFixture());
  }, 60000);

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    ctx.throttlerStorage.storage.clear();
    ownerToken = await registerConfirmedUser(ctx, 'viewer-owner@example.com');
    otherToken = await registerConfirmedUser(ctx, 'viewer-other@example.com');

    const owner = await ctx.dataSource
      .getRepository(User)
      .findOneByOrFail({ email: 'viewer-owner@example.com' });
    const channel = await ctx.dataSource
      .getRepository(Channel)
      .findOneByOrFail({ user_id: owner.id });

    ready = await createVideoRow(ctx.dataSource, channel, {
      status: 'ready',
      original_filename: 'fixture-video.mp4',
      size_bytes: source.length,
      duration_seconds: 2,
      metadata: {
        width: 320,
        height: 240,
        video_codec: 'h264',
        audio_codec: 'aac',
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
        bit_rate: null,
        frame_rate: 25,
      },
    });
    await storage.putObject(
      ready.source_key,
      source,
      'video/mp4',
      source.length,
    );
    const thumbnailKey = `videos/${ready.id}/thumbnail.jpg`;
    await storage.putObject(thumbnailKey, Buffer.from('jpeg'), 'image/jpeg', 4);
    await ctx.dataSource
      .getRepository(Video)
      .update({ id: ready.id }, { thumbnail_key: thumbnailKey });

    processing = await createVideoRow(ctx.dataSource, channel);
  });

  const get = (path: string, token?: string) => {
    const req = request(ctx.app.getHttpServer()).get(path);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  // 1. GET /videos/{public_id}
  it('returns-owner-video-details', async () => {
    const res = await get(`/videos/${ready.public_id}`, ownerToken).expect(200);

    expect(res.body).toMatchObject({
      public_id: ready.public_id,
      status: 'ready',
      size_bytes: source.length,
      duration_seconds: 2,
      metadata: { width: 320 },
    });
    expect(res.body.thumbnail_url).toEqual(expect.any(String));
    const thumb = await fetch(res.body.thumbnail_url);
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get('content-type')).toBe('image/jpeg');
  });

  it('hides-video-from-other-users', async () => {
    const res = await get(`/videos/${ready.public_id}`, otherToken).expect(404);

    expect(res.body.error).toBe('VIDEO_NOT_FOUND');
  });

  it('requires-authentication', async () => {
    await get(`/videos/${ready.public_id}`).expect(401);
  });

  // 2. GET /videos/{public_id}/stream e /download
  it('stream-redirects-to-range-capable-url', async () => {
    const res = await get(
      `/videos/${ready.public_id}/stream`,
      ownerToken,
    ).expect(302);

    expect(res.headers['cache-control']).toBe('no-store');
    const location = new URL(res.headers.location);
    expect(location.host).toBe(new URL(process.env.S3_PUBLIC_ENDPOINT!).host);

    const partial = await fetch(location, {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(
      `bytes 0-1023/${source.length}`,
    );
    expect((await partial.arrayBuffer()).byteLength).toBe(1024);
  });

  it('download-redirects-to-attachment', async () => {
    const res = await get(
      `/videos/${ready.public_id}/download`,
      ownerToken,
    ).expect(302);

    const file = await fetch(res.headers.location);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toContain(
      'attachment; filename="fixture-video.mp4"',
    );
    expect((await file.arrayBuffer()).byteLength).toBe(source.length);
  });

  it('stream-rejects-video-not-ready', async () => {
    const res = await get(
      `/videos/${processing.public_id}/stream`,
      ownerToken,
    ).expect(409);

    expect(res.body.error).toBe('VIDEO_NOT_READY');
  });
});
