/**
 * Worker-side errors (phase-03-videos/TD-08, TD-11). They never reach HTTP:
 * the processor maps them to the job outcome.
 */

/** The source is not a usable video (definitive — no retry). */
export class InvalidMediaException extends Error {
  constructor(reason: string) {
    super(`Invalid media: ${reason}`);
    this.name = 'InvalidMediaException';
  }
}

/** ffprobe/ffmpeg failed or timed out (recoverable — retried). */
export class MediaToolException extends Error {
  constructor(
    public readonly tool: string,
    reason: string,
  ) {
    super(`${tool} failed: ${reason}`);
    this.name = 'MediaToolException';
  }
}
