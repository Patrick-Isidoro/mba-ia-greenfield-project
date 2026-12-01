import type {
  UploadSessionDto,
  UploadStatusResponseDto,
  VideoStatusResponseDto,
  VideoUploadResponseDto,
} from './dto/upload-session-response.dto';
import type { Video } from './entities/video.entity';
import type { UploadSession, VideoUpload } from './videos.types';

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
