import { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';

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
