/** Upper bound for one ffprobe/ffmpeg run (reads a 10 GiB source over HTTP). */
export const MEDIA_TOOL_TIMEOUT_MS = 10 * 60 * 1000;

/** Thumbnail width; height keeps the aspect ratio (scale=W:-2). */
export const THUMBNAIL_WIDTH = 1280;

/** Thumbnail frame position as a fraction of the duration (phase-03-videos/TD-08). */
export const THUMBNAIL_POSITION_RATIO = 0.1;

/** Keep stderr excerpts short in error messages persisted on the video. */
export const MEDIA_TOOL_STDERR_LIMIT = 500;
