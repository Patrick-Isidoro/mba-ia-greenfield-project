import { ApiProperty } from '@nestjs/swagger';
import { VIDEO_STATUS, type VideoStatus } from '../videos.constants';

export class PresignedPartDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({
    description:
      'Presigned PUT URL for this part, sent straight to the storage',
  })
  url: string;
}

export class UploadedPartDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({ example: 67108864 })
  size_bytes: number;
}

export class UploadSessionDto {
  @ApiProperty({ example: 67108864 })
  part_size_bytes: number;

  @ApiProperty({ example: 160 })
  part_count: number;

  @ApiProperty({ format: 'date-time' })
  expires_at: string;

  @ApiProperty({
    type: [PresignedPartDto],
    description: 'URLs for the parts still to be uploaded',
  })
  parts: PresignedPartDto[];

  @ApiProperty({
    type: [UploadedPartDto],
    required: false,
    description: 'Parts already received by the storage (resume only)',
  })
  uploaded_parts?: UploadedPartDto[];
}

export class VideoUploadResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ', description: 'Unique video URL id' })
  public_id: string;

  @ApiProperty({ example: 'My trip' })
  title: string;

  @ApiProperty({ enum: Object.values(VIDEO_STATUS), example: 'draft' })
  status: VideoStatus;

  @ApiProperty({ type: UploadSessionDto })
  upload: UploadSessionDto;
}

export class UploadStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ enum: Object.values(VIDEO_STATUS), example: 'draft' })
  status: VideoStatus;

  @ApiProperty({ type: UploadSessionDto })
  upload: UploadSessionDto;
}

export class VideoStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ enum: Object.values(VIDEO_STATUS), example: 'processing' })
  status: VideoStatus;
}
