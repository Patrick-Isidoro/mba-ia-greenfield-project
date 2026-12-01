import { randomBytes } from 'node:crypto';

/**
 * Unique video URL identifier (phase-03-videos/TD-09): 8 random bytes
 * encoded as base64url = 11 URL-safe characters (64 bits of entropy).
 */
export function generatePublicId(): string {
  return randomBytes(8).toString('base64url');
}
