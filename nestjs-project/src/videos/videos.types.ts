import type { PresignedPart, UploadedPart } from '../storage/storage.types';
import type { Video } from './entities/video.entity';

export interface UploadSession {
  partSizeBytes: number;
  partCount: number;
  expiresAt: Date;
  /** Presigned PUT URLs for the parts the client still has to send. */
  parts: PresignedPart[];
  /** Parts already received by the storage (resume only). */
  uploadedParts?: UploadedPart[];
}

export interface VideoUpload {
  video: Video;
  upload: UploadSession;
}

/** Payload of the `process-video` job (### Events/Messages). */
export interface ProcessVideoJobData {
  videoId: string;
}

export interface VideoDetails {
  video: Video;
  /** Presigned GET URL of the thumbnail, or null before processing. */
  thumbnailUrl: string | null;
}
