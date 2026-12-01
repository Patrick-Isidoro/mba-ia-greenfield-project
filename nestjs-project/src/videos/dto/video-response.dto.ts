import { ApiProperty } from '@nestjs/swagger';
import { VIDEO_STATUS, type VideoStatus } from '../videos.constants';

export class VideoMetadataDto {
  @ApiProperty({ nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ nullable: true, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({ nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ nullable: true, example: 'mov,mp4,m4a,3gp,3g2,mj2' })
  format_name: string | null;

  @ApiProperty({ nullable: true, example: 4500000 })
  bit_rate: number | null;

  @ApiProperty({ nullable: true, example: 29.97 })
  frame_rate: number | null;
}

export class VideoResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ', description: 'Unique video URL id' })
  public_id: string;

  @ApiProperty({ example: 'My trip' })
  title: string;

  @ApiProperty({ enum: Object.values(VIDEO_STATUS), example: 'ready' })
  status: VideoStatus;

  @ApiProperty({ example: 'my-trip.mp4' })
  original_filename: string;

  @ApiProperty({ example: 'video/mp4' })
  content_type: string;

  @ApiProperty({ example: 734003200 })
  size_bytes: number;

  @ApiProperty({ nullable: true, example: 125.4 })
  duration_seconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty({
    nullable: true,
    description: 'Presigned GET URL of the thumbnail',
  })
  thumbnail_url: string | null;

  @ApiProperty({ nullable: true })
  processing_error: string | null;

  @ApiProperty({ format: 'date-time' })
  created_at: string;

  @ApiProperty({ format: 'date-time' })
  updated_at: string;
}
