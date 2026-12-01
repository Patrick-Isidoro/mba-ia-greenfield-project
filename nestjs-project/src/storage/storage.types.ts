export interface PresignedPart {
  partNumber: number;
  url: string;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export interface StoredObjectInfo {
  sizeBytes: number;
  contentType: string | null;
}

export type UrlAudience = 'public' | 'internal';

export interface PresignGetOptions {
  expiresIn: number;
  audience: UrlAudience;
  downloadFilename?: string;
}
