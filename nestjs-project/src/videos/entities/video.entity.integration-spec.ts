import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { ALL_ENTITIES } from '../../test/test-entities';
import { User } from '../../users/entities/user.entity';
import { VIDEO_STATUS, videoSourceKey } from '../videos.constants';
import { Video } from './video.entity';

const TEN_GIB = 10737418240;

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let userRepository: Repository<User>;
  let channelRepository: Repository<Channel>;
  let videoRepository: Repository<Video>;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    userRepository = dataSource.getRepository(User);
    channelRepository = dataSource.getRepository(Channel);
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  let counter = 0;
  async function createChannel(): Promise<Channel> {
    const n = ++counter;
    const user = await userRepository.save(
      userRepository.create({
        email: `video_owner_${n}@example.com`,
        password: 'hashed',
      }),
    );
    return channelRepository.save(
      channelRepository.create({
        name: `owner${n}`,
        nickname: `video_owner_${n}`,
        user_id: user.id,
      }),
    );
  }

  function buildVideo(channel: Channel, overrides: Partial<Video> = {}): Video {
    const id = randomUUID();
    return videoRepository.create({
      id,
      public_id: `pid${String(++counter).padStart(8, '0')}`,
      channel_id: channel.id,
      title: 'My video',
      original_filename: 'my-video.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      source_key: videoSourceKey(id),
      upload_id: 'upload-1',
      part_size_bytes: 5242880,
      part_count: 1,
      ...overrides,
    });
  }

  it('defaults status to draft and nullable processing fields to null', async () => {
    const channel = await createChannel();

    const saved = await videoRepository.save(buildVideo(channel));
    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.status).toBe(VIDEO_STATUS.DRAFT);
    expect(found.thumbnail_key).toBeNull();
    expect(found.duration_seconds).toBeNull();
    expect(found.metadata).toBeNull();
    expect(found.processing_error).toBeNull();
    expect(found.created_at).toBeInstanceOf(Date);
    expect(found.updated_at).toBeInstanceOf(Date);
  });

  it('enforces a unique public_id', async () => {
    const channel = await createChannel();
    await videoRepository.save(
      buildVideo(channel, { public_id: 'dupPublicId' }),
    );

    await expect(
      videoRepository.save(buildVideo(channel, { public_id: 'dupPublicId' })),
    ).rejects.toThrow(/duplicate key/);
  });

  it('rejects a status outside the enum', async () => {
    const channel = await createChannel();
    const saved = await videoRepository.save(buildVideo(channel));

    await expect(
      dataSource.query(
        `UPDATE "videos" SET "status" = 'published' WHERE id = $1`,
        [saved.id],
      ),
    ).rejects.toThrow(/invalid input value for enum/);
  });

  it('reads a 10 GiB size_bytes back as a number', async () => {
    const channel = await createChannel();

    const saved = await videoRepository.save(
      buildVideo(channel, { size_bytes: TEN_GIB }),
    );
    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.size_bytes).toBe(TEN_GIB);
    expect(typeof found.size_bytes).toBe('number');
  });

  it('stores processing metadata as jsonb', async () => {
    const channel = await createChannel();
    const metadata = {
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      bit_rate: 4_500_000,
      frame_rate: 29.97,
    };

    const saved = await videoRepository.save(
      buildVideo(channel, { metadata, duration_seconds: 12.5 }),
    );
    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.metadata).toEqual(metadata);
    expect(found.duration_seconds).toBe(12.5);
  });

  it('removes the videos of a channel when the channel is deleted', async () => {
    const channel = await createChannel();
    await videoRepository.save(buildVideo(channel));
    await videoRepository.save(buildVideo(channel));

    await channelRepository.delete({ id: channel.id });

    expect(await videoRepository.countBy({ channel_id: channel.id })).toBe(0);
  });

  it('links each video to its channel', async () => {
    const channel = await createChannel();
    const saved = await videoRepository.save(buildVideo(channel));

    const found = await videoRepository.findOneOrFail({
      where: { id: saved.id },
      relations: { channel: true },
    });

    expect(found.channel.id).toBe(channel.id);
  });
});
