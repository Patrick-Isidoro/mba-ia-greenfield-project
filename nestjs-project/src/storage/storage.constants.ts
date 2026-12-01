/** S3 client for server-side calls (Compose service name, phase-03-videos/TD-02). */
export const STORAGE_S3_CLIENT = Symbol('STORAGE_S3_CLIENT');

/** S3 client used only to sign URLs handed to clients (S3_PUBLIC_ENDPOINT). */
export const STORAGE_S3_PUBLIC_CLIENT = Symbol('STORAGE_S3_PUBLIC_CLIENT');

/** Maximum parts returned per ListParts page (S3 API limit). */
export const LIST_PARTS_PAGE_SIZE = 1000;
