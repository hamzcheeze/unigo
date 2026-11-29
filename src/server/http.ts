export function jsonReply(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export class BodyTooLargeError extends Error {
  constructor() {
    super("body_too_large");
  }
}

export async function readBoundedText(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<string> {
  const reader = body?.getReader();
  if (!reader) throw new Error("invalid_body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new BodyTooLargeError();
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(combined);
}

export const REQUEST_BODY_LIMIT_BYTES = 8192;

export async function readRequestText(request: Request): Promise<string> {
  return readBoundedText(request.body, REQUEST_BODY_LIMIT_BYTES);
}

export async function readRequestJson(request: Request): Promise<unknown> {
  return JSON.parse(await readRequestText(request));
}
