import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ACCEPTED_VIDEO_CONTENT_TYPES,
  type AcceptedVideoContentType,
  VIDEO_FILENAME_MAX_LENGTH,
  VIDEO_TITLE_MAX_LENGTH,
} from '../videos.constants';

export class InitiateUploadDto {
  /** Original file name, used for the default title and the download name. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(VIDEO_FILENAME_MAX_LENGTH)
  filename: string;

  /** File size in bytes; the upper limit is UPLOAD_MAX_SIZE_BYTES (10 GiB). */
  @IsInt()
  @Min(1)
  size_bytes: number;

  @IsIn(ACCEPTED_VIDEO_CONTENT_TYPES)
  content_type: AcceptedVideoContentType;

  /** Optional; defaults to the filename without extension. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(VIDEO_TITLE_MAX_LENGTH)
  title?: string;
}
