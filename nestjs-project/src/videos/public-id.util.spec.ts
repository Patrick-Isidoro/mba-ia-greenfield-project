import { generatePublicId } from './public-id.util';

describe('generatePublicId', () => {
  it('returns 11 URL-safe base64 characters', () => {
    expect(generatePublicId()).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it('returns a different value on each call', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generatePublicId()));
    expect(ids.size).toBe(1000);
  });
});
