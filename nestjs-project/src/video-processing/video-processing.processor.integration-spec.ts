import { readFile } from 'node:fs/promises';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import {
  createAudioOnlyFixture,
  createVideoFixture,
} from '../test/video-fixture';
import { createUserWithChannel, createVideoRow } from '../test/video-test-data';
import { Video } from '../videos/entities/video.entity';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
} from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { WorkerModule } from '../worker.module';

const FAST_RETRY = {
  attempts: 3,
  backoff: { type: 'fixed' as const, delay: 50 },
};

/** Polls until the job leaves the active/waiting/delayed states. */
async function waitForFinalState(
  queue: Queue,
  jobId: string,
  timeoutMs = 30000,
): Promise<{ state: string; job: Job }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await queue.getJob(jobId);
    const state = job ? await job.getState() : 'missing';
    if (job && (state === 'completed' || state === 'failed')) {
      return { state, job };
    }
    if (Date.now() > deadline) {
      throw new Error(`Job ${jobId} still ${state} after ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('VideoProcessingProcessor (integration — Redis + DB + MinIO + FFmpeg)', () => {
  let module: TestingModule;
  let queue: Queue;
  let dataSource: DataSource;
  let storage: StorageService;
  let videosService: VideosService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await module.init(); // starts the BullMQ worker
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
    dataSource = module.get(DataSource);
    storage = module.get(StorageService);
    videosService = module.get(VideosService);
  }, 60000);

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function processingVideo(sourcePath?: string): Promise<Video> {
    const { channel } = await createUserWithChannel(dataSource);
    const video = await createVideoRow(dataSource, channel);
    if (sourcePath) {
      const body = await readFile(sourcePath);
      await storage.putObject(video.source_key, body, 'video/mp4', body.length);
    }
    return video;
  }

  const reload = (id: string) =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  it('consumes a process-video job and leaves the video ready', async () => {
    const video = await processingVideo(await createVideoFixture());

    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      {
        jobId: video.id,
        ...FAST_RETRY,
      },
    );
    const { state } = await waitForFinalState(queue, video.id);

    expect(state).toBe('completed');
    const row = await reload(video.id);
    expect(row.status).toBe('ready');
    expect(row.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
  }, 60000);

  it('fails an audio-only source immediately, without retries', async () => {
    const video = await processingVideo(await createAudioOnlyFixture());

    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      {
        jobId: video.id,
        ...FAST_RETRY,
      },
    );
    const { state, job } = await waitForFinalState(queue, video.id);

    expect(state).toBe('failed');
    expect(job.attemptsMade).toBe(1);
    const row = await reload(video.id);
    expect(row.status).toBe('failed');
    expect(row.processing_error).toContain('no video stream');
  }, 60000);

  it('retries a transient error and only marks failed on the last attempt', async () => {
    const video = await processingVideo(); // no source object → ffprobe fails (404)
    const markFailed = jest.spyOn(videosService, 'markFailed');

    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      {
        jobId: video.id,
        ...FAST_RETRY,
      },
    );
    const { state, job } = await waitForFinalState(queue, video.id);

    expect(state).toBe('failed');
    expect(job.attemptsMade).toBe(3);
    expect(markFailed).toHaveBeenCalledTimes(1);
    const row = await reload(video.id);
    expect(row.status).toBe('failed');
    expect(row.processing_error).toContain('ffprobe failed');
  }, 60000);
});
