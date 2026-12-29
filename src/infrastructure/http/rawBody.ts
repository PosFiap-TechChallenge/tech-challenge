import type { IncomingMessage, ServerResponse } from 'node:http';

declare module 'http' {
  interface IncomingMessage {
    /** Corpo exatamente como chegou, guardado pelo parser JSON para conferir assinaturas. */
    rawBody?: Buffer;
  }
}

/** Opcao `verify` do `express.json`: guarda os bytes recebidos antes do parse. */
export function captureRawBody(req: IncomingMessage, _res: ServerResponse, buffer: Buffer): void {
  req.rawBody = buffer;
}
