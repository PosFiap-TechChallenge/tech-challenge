import { createHmac, timingSafeEqual } from 'node:crypto';
import { inject, injectable } from 'inversify';
import { TYPES } from '../../application/dto/Types.ts';
import { UnauthorizedError } from '../../application/exceptions/AppError.ts';
import type {
  SignedWebhook,
  WebhookSignatureVerifier,
} from '../../domain/providers/WebhookSignatureVerifier.ts';

const SIGNATURE_PATTERN = /^sha256=([0-9a-f]{64})$/i;
const TIMESTAMP_PATTERN = /^\d{1,12}$/;

export type WebhookConfig = {
  secret: string;
  toleranceSeconds: number;
};

function invalidSignature(): UnauthorizedError {
  return new UnauthorizedError('Assinatura do webhook invalida', 'INVALID_SIGNATURE');
}

/**
 * Assinatura HMAC-SHA256 de `"<timestamp>.<corpo bruto>"` em hexadecimal, no header
 * `sha256=<hex>`. A comparacao e em tempo constante e o timestamp (segundos Unix) so
 * vale dentro da janela configurada, para recusar o reenvio de avisos capturados.
 */
@injectable()
export class HmacWebhookSignatureVerifier implements WebhookSignatureVerifier {
  constructor(
    @inject(TYPES.WebhookConfig)
    private readonly config: WebhookConfig,
  ) {}

  verify({ timestamp, signature, payload }: SignedWebhook): void {
    if (!timestamp || !signature) {
      throw new UnauthorizedError('Assinatura do webhook ausente', 'MISSING_SIGNATURE');
    }

    const received = this.parseSignature(signature);

    this.assertFresh(timestamp);

    if (!timingSafeEqual(received, this.digest(timestamp, payload))) {
      throw invalidSignature();
    }
  }

  private parseSignature(signature: string): Buffer {
    const hex = SIGNATURE_PATTERN.exec(signature)?.[1];

    if (hex === undefined) {
      throw invalidSignature();
    }

    return Buffer.from(hex, 'hex');
  }

  private assertFresh(timestamp: string): void {
    if (!TIMESTAMP_PATTERN.test(timestamp)) {
      throw invalidSignature();
    }

    const nowSeconds = Math.floor(Date.now() / 1000);

    if (Math.abs(nowSeconds - Number(timestamp)) > this.config.toleranceSeconds) {
      throw new UnauthorizedError('Assinatura do webhook expirada', 'EXPIRED_SIGNATURE');
    }
  }

  private digest(timestamp: string, payload: Uint8Array): Buffer {
    return createHmac('sha256', this.config.secret)
      .update(`${timestamp}.`)
      .update(payload)
      .digest();
  }
}
