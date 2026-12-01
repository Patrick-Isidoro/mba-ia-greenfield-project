/**
 * Jest setup (runs after `dotenv/config`). Isolates the test run from the
 * services the developer stack keeps running (phase-03-videos/TD-15):
 * - a dedicated BullMQ prefix, so the Compose `video-worker` never consumes
 *   test jobs and test workers never consume development jobs;
 * - presigned URLs signed for the internal endpoint, because the test
 *   "client" runs inside the Compose network, not on the host;
 * - the S3 minimum part size, so multipart uploads run with small fixtures.
 */
process.env.QUEUE_PREFIX = 'streamtube-test';
process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://minio:9000';
process.env.UPLOAD_PART_SIZE_BYTES = '5242880';
