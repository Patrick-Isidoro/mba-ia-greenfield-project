/** Uploads one part to a presigned `UploadPart` URL, as a browser client would. */
export async function putToPresignedUrl(
  url: string,
  body: Buffer,
): Promise<Response> {
  return fetch(url, { method: 'PUT', body: new Uint8Array(body) });
}
