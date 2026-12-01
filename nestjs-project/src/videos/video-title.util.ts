import { VIDEO_TITLE_MAX_LENGTH } from './videos.constants';

/**
 * Draft title (phase-03-videos/TD-06, revision 2026-11-30): the title sent by
 * the client, or the original filename without its extension.
 */
export function resolveDraftTitle(filename: string, title?: string): string {
  const explicit = title?.trim();
  const withoutExtension = filename.replace(/\.[^./\\]*$/, '').trim();
  const resolved = explicit || withoutExtension || filename.trim();
  return resolved.slice(0, VIDEO_TITLE_MAX_LENGTH);
}
