/** Video status lifecycle (phase-03-videos/TD-11). */
export const VIDEO_STATUS = {
  DRAFT: 'draft',
  PROCESSING: 'processing',
  READY: 'ready',
  FAILED: 'failed',
} as const;

export type VideoStatus = (typeof VIDEO_STATUS)[keyof typeof VIDEO_STATUS];

/** Content types accepted at upload initiation (phase-03-videos/TD-05). */
export const ACCEPTED_VIDEO_CONTENT_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
] as const;

export type AcceptedVideoContentType =
  (typeof ACCEPTED_VIDEO_CONTENT_TYPES)[number];

/** BullMQ queue and job names (phase-03-videos/TD-01). */
export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';

/** Object storage keys (phase-03-videos/TD-03). */
export const videoSourceKey = (videoId: string): string =>
  `videos/${videoId}/source`;
export const videoThumbnailKey = (videoId: string): string =>
  `videos/${videoId}/thumbnail.jpg`;

export const VIDEO_TITLE_MAX_LENGTH = 100;
export const VIDEO_FILENAME_MAX_LENGTH = 255;
export const PUBLIC_ID_LENGTH = 11;
