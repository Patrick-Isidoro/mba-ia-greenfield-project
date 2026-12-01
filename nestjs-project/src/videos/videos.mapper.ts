import type {
  UploadSessionDto,
  UploadStatusResponseDto,
  VideoStatusResponseDto,
  VideoUploadResponseDto,
} from './dto/upload-session-response.dto';
import type { VideoResponseDto } from './dto/video-response.dto';
import type { Video } from './entities/video.entity';
import type { UploadSession, VideoDetails, VideoUpload } from './videos.types';

/** Maps domain results to the snake_case HTTP contract (### API Contracts). */
export function toUploadSessionDto(upload: UploadSession): UploadSessionDto {
  return {
    part_size_bytes: upload.partSizeBytes,
    part_count: upload.partCount,
    expires_at: upload.expiresAt.toISOString(),
    parts: upload.parts.map((p) => ({ part_number: p.partNumber, url: p.url })),
    ...(upload.uploadedParts && {
      uploaded_parts: upload.uploadedParts.map((p) => ({
        part_number: p.partNumber,
        size_bytes: p.sizeBytes,
      })),
    }),
  };
}

export function toVideoUploadResponse({
  video,
  upload,
}: VideoUpload): VideoUploadResponseDto {
  return {
    id: video.id,
    public_id: video.public_id,
    title: video.title,
    status: video.status,
    upload: toUploadSessionDto(upload),
  };
}

export function toUploadStatusResponse({
  video,
  upload,
}: VideoUpload): UploadStatusResponseDto {
  return {
    id: video.id,
    public_id: video.public_id,
    status: video.status,
    upload: toUploadSessionDto(upload),
  };
}

export function toVideoStatusResponse(video: Video): VideoStatusResponseDto {
  return { id: video.id, public_id: video.public_id, status: video.status };
}

export function toVideoResponse({
  video,
  thumbnailUrl,
}: VideoDetails): VideoResponseDto {
  return {
    id: video.id,
    public_id: video.public_id,
    title: video.title,
    status: video.status,
    original_filename: video.original_filename,
    content_type: video.content_type,
    size_bytes: video.size_bytes,
    duration_seconds: video.duration_seconds,
    metadata: video.metadata,
    thumbnail_url: thumbnailUrl,
    processing_error: video.processing_error,
    created_at: video.created_at.toISOString(),
    updated_at: video.updated_at.toISOString(),
  };
}
