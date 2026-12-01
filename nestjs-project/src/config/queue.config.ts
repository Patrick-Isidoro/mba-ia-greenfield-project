import { registerAs } from '@nestjs/config';

/** BullMQ on Redis (phase-03-videos/TD-01). */
export default registerAs('queue', () => ({
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  prefix: process.env.QUEUE_PREFIX || 'streamtube',
}));
