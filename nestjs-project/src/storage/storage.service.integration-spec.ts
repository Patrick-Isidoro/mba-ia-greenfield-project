import { randomBytes, randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';
import { putToPresignedUrl as putPart } from '../test/presigned-upload';

const MIB = 1024 * 1024;

describe('StorageService (integration — MinIO)', () => {
  let module: TestingModule;
  let storage: StorageService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await module.close();
  });

  const newKey = (): string => `test/storage/${randomUUID()}/source`;

  describe('multipart upload through presigned part URLs', () => {
    it('assembles the parts into one object whose size is their sum', async () => {
      const key = newKey();
      const part1 = randomBytes(5 * MIB);
      const part2 = randomBytes(123_456);
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      const urls = await storage.presignUploadParts(key, uploadId, [1, 2], 600);
      expect(urls.map((u) => u.partNumber)).toEqual([1, 2]);
      expect((await putPart(urls[0].url, part1)).status).toBe(200);
      expect((await putPart(urls[1].url, part2)).status).toBe(200);

      const parts = await storage.listParts(key, uploadId);
      expect(parts).toHaveLength(2);
      expect(parts.map((p) => p.sizeBytes)).toEqual([
        part1.length,
        part2.length,
      ]);
      expect(parts.every((p) => p.etag.length > 0)).toBe(true);

      await storage.completeMultipartUpload(key, uploadId, parts);

      const head = await storage.headObject(key);
      expect(head).toEqual({
        sizeBytes: part1.length + part2.length,
        contentType: 'video/mp4',
      });
    });

    it('lists only the parts already sent (resume)', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      const [url1] = await storage.presignUploadParts(key, uploadId, [1], 600);
      await putPart(url1.url, randomBytes(5 * MIB));

      const parts = await storage.listParts(key, uploadId);

      expect(parts.map((p) => p.partNumber)).toEqual([1]);
      await storage.abortMultipartUpload(key, uploadId);
    });

    it('rejects listing parts of an aborted upload', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      await storage.abortMultipartUpload(key, uploadId);

      await expect(storage.listParts(key, uploadId)).rejects.toThrow();
      expect(await storage.headObject(key)).toBeNull();
    });
  });

  describe('objects', () => {
    it('returns null from headObject for a missing key', async () => {
      expect(await storage.headObject(newKey())).toBeNull();
    });

    it('stores an object with putObject', async () => {
      const key = newKey();
      const body = Buffer.from('thumbnail-bytes');

      await storage.putObject(key, body, 'image/jpeg', body.length);

      expect(await storage.headObject(key)).toEqual({
        sizeBytes: body.length,
        contentType: 'image/jpeg',
      });
    });

    it('serves a byte range from a presigned GET URL with 206', async () => {
      const key = newKey();
      const body = randomBytes(4096);
      await storage.putObject(key, body, 'video/mp4', body.length);
      const url = await storage.presignGetObject(key, {
        expiresIn: 600,
        audience: 'public',
      });

      const res = await fetch(url, { headers: { Range: 'bytes=0-1023' } });

      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe('bytes 0-1023/4096');
      const received = Buffer.from(await res.arrayBuffer());
      expect(received.equals(body.subarray(0, 1024))).toBe(true);
    });

    it('serves a download URL with an attachment Content-Disposition', async () => {
      const key = newKey();
      await storage.putObject(key, Buffer.from('abc'), 'video/mp4', 3);
      const url = await storage.presignGetObject(key, {
        expiresIn: 600,
        audience: 'public',
        downloadFilename: 'Minhas Férias.mp4',
      });

      const res = await fetch(url);

      expect(res.status).toBe(200);
      const disposition = res.headers.get('content-disposition') ?? '';
      expect(disposition).toContain('attachment;');
      expect(disposition).toContain('filename="Minhas F_rias.mp4"');
      expect(disposition).toContain(
        `filename*=UTF-8''${encodeURIComponent('Minhas Férias.mp4')}`,
      );
    });
  });

  describe('URL audience', () => {
    it('signs public URLs for S3_PUBLIC_ENDPOINT and internal ones for S3_ENDPOINT', async () => {
      const base = storageConfig();
      const isolated = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
          StorageModule,
        ],
      })
        .overrideProvider(storageConfig.KEY)
        .useValue({
          ...base,
          publicEndpoint: 'http://videos.example.test:9000',
        })
        .compile();
      const service = isolated.get(StorageService);
      const key = newKey();

      const publicUrl = await service.presignGetObject(key, {
        expiresIn: 60,
        audience: 'public',
      });
      const internalUrl = await service.presignGetObject(key, {
        expiresIn: 60,
        audience: 'internal',
      });

      expect(new URL(publicUrl).host).toBe('videos.example.test:9000');
      expect(new URL(internalUrl).host).toBe(new URL(base.endpoint).host);
      await isolated.close();
    });
  });
});
