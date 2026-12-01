import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import {
  UploadStatusResponseDto,
  VideoStatusResponseDto,
  VideoUploadResponseDto,
} from './dto/upload-session-response.dto';
import {
  toUploadStatusResponse,
  toVideoStatusResponse,
  toVideoResponse,
  toVideoUploadResponse,
} from './videos.mapper';
import { VideosService } from './videos.service';

const errorSchema = { $ref: getSchemaPath(ApiErrorEnvelope) };

@ApiTags('videos')
@ApiBearerAuth('access-token')
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Pre-registers the video as a draft in the caller channel and opens a multipart upload. ' +
      'The client PUTs each part to the returned presigned URLs (the file never goes through the API) ' +
      'and then calls POST /videos/{public_id}/upload/complete.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created',
    type: VideoUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'CHANNEL_NOT_FOUND',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 413,
    description: 'VIDEO_FILE_TOO_LARGE',
    schema: errorSchema,
  })
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ): Promise<VideoUploadResponseDto> {
    return toVideoUploadResponse(
      await this.videosService.initiateUpload(user.sub, dto),
    );
  }

  @Get(':publicId/upload')
  @ApiOperation({
    summary: 'Resume a video upload',
    description:
      'Lists the parts the storage already received and returns fresh presigned URLs only for the missing parts.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload in progress',
    type: UploadStatusResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 409,
    description: 'UPLOAD_NOT_IN_PROGRESS',
    schema: errorSchema,
  })
  async getUploadStatus(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadStatusResponseDto> {
    return toUploadStatusResponse(
      await this.videosService.getUploadStatus(user.sub, publicId),
    );
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Complete a video upload',
    description:
      'Closes the multipart upload, moves the video to processing and enqueues the processing job. Idempotent while the video is processing.',
  })
  @ApiResponse({
    status: 202,
    description: 'Processing scheduled',
    type: VideoStatusResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 409,
    description: 'UPLOAD_INCOMPLETE or UPLOAD_NOT_IN_PROGRESS',
    schema: errorSchema,
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoStatusResponseDto> {
    return toVideoStatusResponse(
      await this.videosService.completeUpload(user.sub, publicId),
    );
  }

  @Get(':publicId')
  @ApiOperation({
    summary: 'Get a video by its unique URL id',
    description:
      'Owner only in this phase (public access comes with publishing).',
  })
  @ApiResponse({ status: 200, description: 'Video', type: VideoResponseDto })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: errorSchema,
  })
  async getVideo(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoResponseDto> {
    return toVideoResponse(
      await this.videosService.getDetails(user.sub, publicId),
    );
  }

  @Get(':publicId/stream')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Stream a ready video',
    description:
      'Redirects (302) to a short-lived presigned URL; the storage serves Range requests with 206 Partial Content.',
  })
  @ApiResponse({ status: 302, description: 'Location: presigned stream URL' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_READY',
    schema: errorSchema,
  })
  async streamVideo(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<{ url: string; statusCode: number }> {
    return {
      url: await this.videosService.getStreamUrl(user.sub, publicId),
      statusCode: HttpStatus.FOUND,
    };
  }

  @Get(':publicId/download')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Download the original video file',
    description:
      'Redirects (302) to a short-lived presigned URL served as an attachment with the original filename.',
  })
  @ApiResponse({ status: 302, description: 'Location: presigned download URL' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_READY',
    schema: errorSchema,
  })
  async downloadVideo(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<{ url: string; statusCode: number }> {
    return {
      url: await this.videosService.getDownloadUrl(user.sub, publicId),
      statusCode: HttpStatus.FOUND,
    };
  }
}
