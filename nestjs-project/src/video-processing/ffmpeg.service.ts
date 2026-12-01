import { spawn } from 'node:child_process';
import { Injectable } from '@nestjs/common';
import { MediaToolException } from './exceptions/media.exceptions';
import type { FfprobeOutput } from './probe.util';
import {
  MEDIA_TOOL_STDERR_LIMIT,
  MEDIA_TOOL_TIMEOUT_MS,
  THUMBNAIL_WIDTH,
} from './video-processing.constants';

/**
 * Runs the OS-installed ffprobe/ffmpeg (phase-03-videos/TD-08) without a
 * shell. Inputs may be local paths or presigned HTTP URLs — FFmpeg reads only
 * the byte ranges it needs.
 */
@Injectable()
export class FfmpegService {
  async probe(input: string): Promise<FfprobeOutput> {
    const stdout = await this.run('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      input,
    ]);
    try {
      return JSON.parse(stdout) as FfprobeOutput;
    } catch {
      throw new MediaToolException('ffprobe', 'output is not valid JSON');
    }
  }

  async extractFrame(
    input: string,
    atSeconds: number,
    outputPath: string,
  ): Promise<void> {
    await this.run('ffmpeg', [
      '-v',
      'error',
      '-ss',
      String(atSeconds),
      '-i',
      input,
      '-frames:v',
      '1',
      '-vf',
      `scale=${THUMBNAIL_WIDTH}:-2`,
      '-y',
      outputPath,
    ]);
  }

  private run(tool: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(tool, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, MEDIA_TOOL_TIMEOUT_MS);

      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(new MediaToolException(tool, error.message));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (timedOut) {
          reject(new MediaToolException(tool, 'timed out'));
        } else if (code !== 0) {
          const detail = Buffer.concat(stderr)
            .toString()
            .trim()
            .slice(0, MEDIA_TOOL_STDERR_LIMIT);
          reject(new MediaToolException(tool, `exit code ${code}: ${detail}`));
        } else {
          resolve(Buffer.concat(stdout).toString());
        }
      });
    });
  }
}
