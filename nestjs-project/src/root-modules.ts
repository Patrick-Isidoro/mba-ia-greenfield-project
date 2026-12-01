import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigType } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import appConfig from './config/app.config';
import authConfig from './config/auth.config';
import databaseConfig from './config/database.config';
import { envValidationSchema } from './config/env.validation';
import mailConfig from './config/mail.config';
import queueConfig from './config/queue.config';
import storageConfig from './config/storage.config';
import swaggerConfig from './config/swagger.config';
import videoConfig from './config/video.config';

/**
 * Global infrastructure shared by both entrypoints — the HTTP API
 * (`AppModule`) and the video worker (`WorkerModule`): validated config,
 * PostgreSQL and the BullMQ connection.
 */
export const rootModules = [
  ConfigModule.forRoot({
    isGlobal: true,
    load: [
      appConfig,
      authConfig,
      databaseConfig,
      mailConfig,
      swaggerConfig,
      storageConfig,
      queueConfig,
      videoConfig,
    ],
    validationSchema: envValidationSchema,
    validationOptions: { allowUnknown: true, abortEarly: false },
  }),
  TypeOrmModule.forRootAsync({
    imports: [ConfigModule],
    inject: [databaseConfig.KEY],
    useFactory: (dbConfig: ConfigType<typeof databaseConfig>) => ({
      type: 'postgres',
      host: dbConfig.host,
      port: dbConfig.port,
      username: dbConfig.username,
      password: dbConfig.password,
      database: dbConfig.name,
      autoLoadEntities: true,
      synchronize: false,
    }),
  }),
  BullModule.forRootAsync({
    inject: [queueConfig.KEY],
    useFactory: (queue: ConfigType<typeof queueConfig>) => ({
      connection: { host: queue.host, port: queue.port },
      prefix: queue.prefix,
    }),
  }),
];
