import { registerAs } from '@nestjs/config';

/**
 * S3-compatible object storage (phase-03-videos/TD-02).
 * `endpoint` is used for server-side calls inside the Compose network;
 * `publicEndpoint` is only used to sign URLs handed to clients.
 */
export default registerAs('storage', () => ({
  endpoint: process.env.S3_ENDPOINT || 'http://minio:9000',
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || 'http://localhost:9000',
  region: process.env.S3_REGION || 'us-east-1',
  accessKeyId: process.env.S3_ACCESS_KEY_ID!,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  bucket: process.env.S3_BUCKET || 'streamtube',
}));
