import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { inject, injectable } from 'inversify';
import { TYPES } from '../../../application/dto/Types.ts';
import type { WebhookSignatureVerifier } from '../../../domain/providers/WebhookSignatureVerifier.ts';
import '../rawBody.ts';

export const WEBHOOK_TIMESTAMP_HEADER = 'X-Webhook-Timestamp';
export const WEBHOOK_SIGNATURE_HEADER = 'X-Webhook-Signature';

const EMPTY_BODY = Buffer.alloc(0);

@injectable()
export class WebhookSignatureMiddleware {
  constructor(
    @inject(TYPES.WebhookSignatureVerifier)
    private readonly verifier: WebhookSignatureVerifier,
  ) {}

  handle(): RequestHandler {
    return (req: Request, _res: Response, next: NextFunction): void => {
      this.verifier.verify({
        timestamp: req.get(WEBHOOK_TIMESTAMP_HEADER),
        signature: req.get(WEBHOOK_SIGNATURE_HEADER),
        payload: req.rawBody ?? EMPTY_BODY,
      });

      next();
    };
  }
}
