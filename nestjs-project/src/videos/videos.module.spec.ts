import { BullModule } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { createTestDataSource } from '../test/create-test-data-source';
import { ALL_ENTITIES } from '../test/test-entities';
import { Video } from './entities/video.entity';
import { VideosModule } from './videos.module';

describe('VideosModule', () => {
  it('should compile and expose the Video repository', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        BullModule.forRoot({
          connection: { host: queueConfig().host, port: queueConfig().port },
          prefix: queueConfig().prefix,
        }),
        VideosModule,
      ],
    }).compile();

    expect(module.get(getRepositoryToken(Video))).toBeDefined();
    await module.close();
  }, 30000);
});
