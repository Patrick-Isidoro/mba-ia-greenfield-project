import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VIDEO_STATUS, videoSourceKey } from '../videos/videos.constants';

let counter = 0;

/** Persists a user with its channel, for video tests. */
export async function createUserWithChannel(
  dataSource: DataSource,
): Promise<{ user: User; channel: Channel }> {
  const n = `${Date.now()}_${++counter}`;
  const user = await dataSource.getRepository(User).save({
    email: `video_user_${n}@example.com`,
    password: 'hashed',
    is_confirmed: true,
  });
  const channel = await dataSource.getRepository(Channel).save({
    name: `video_user_${n}`.slice(0, 50),
    nickname: `vu_${n}`.slice(0, 50),
    user_id: user.id,
  });
  return { user, channel };
}

/** Persists a video row for `channel` (defaults: processing, source uploaded elsewhere). */
export async function createVideoRow(
  dataSource: DataSource,
  channel: Channel,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const id = overrides.id ?? randomUUID();
  return dataSource.getRepository(Video).save({
    id,
    public_id: randomBytes(8).toString('base64url'),
    channel_id: channel.id,
    title: 'fixture',
    original_filename: 'fixture.mp4',
    content_type: 'video/mp4',
    size_bytes: 1,
    status: VIDEO_STATUS.PROCESSING,
    source_key: videoSourceKey(id),
    upload_id: null,
    part_size_bytes: 5242880,
    part_count: 1,
    ...overrides,
  });
}
