import { resolveDraftTitle } from './video-title.util';

describe('resolveDraftTitle', () => {
  it('uses the explicit title, trimmed', () => {
    expect(resolveDraftTitle('clip.mp4', '  My trip  ')).toBe('My trip');
  });

  it('falls back to the filename without its last extension', () => {
    expect(resolveDraftTitle('Minhas Férias.final.mp4')).toBe(
      'Minhas Férias.final',
    );
  });

  it('keeps a filename that has no extension', () => {
    expect(resolveDraftTitle('raw-footage')).toBe('raw-footage');
  });

  it('keeps the filename when removing the extension leaves nothing', () => {
    expect(resolveDraftTitle('.mp4')).toBe('.mp4');
  });

  it('truncates to 100 characters', () => {
    expect(resolveDraftTitle(`${'a'.repeat(150)}.mp4`)).toHaveLength(100);
  });
});
