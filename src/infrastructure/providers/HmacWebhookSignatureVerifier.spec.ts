import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedError } from '../../application/exceptions/AppError.ts';
import type { SignedWebhook } from '../../domain/providers/WebhookSignatureVerifier.ts';
import {
  HmacWebhookSignatureVerifier,
  type WebhookConfig,
} from './HmacWebhookSignatureVerifier.ts';

const config: WebhookConfig = {
  secret: 'segredo-do-webhook-com-pelo-menos-32-caracteres',
  toleranceSeconds: 300,
};

const NOW_SECONDS = 1_767_225_600;
const BODY = Buffer.from(
  '{"orderId":"5b4a3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d","decision":"APPROVED"}',
);

function sign(timestamp: string, body: Uint8Array, secret = config.secret): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');

  return `sha256=${digest}`;
}

function signed(overrides: Partial<SignedWebhook> = {}): SignedWebhook {
  const timestamp = String(NOW_SECONDS);

  return { timestamp, signature: sign(timestamp, BODY), payload: BODY, ...overrides };
}

describe('HmacWebhookSignatureVerifier', () => {
  const verifier = new HmacWebhookSignatureVerifier(config);

  function expectRejection(webhook: SignedWebhook, expected: Record<string, unknown>): void {
    expect(() => verifier.verify(webhook)).toThrow(expect.objectContaining(expected));
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_SECONDS * 1000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('assinatura valida', () => {
    it('aceita o corpo assinado com o segredo compartilhado', () => {
      expect(() => verifier.verify(signed())).not.toThrow();
    });

    it('aceita o prefixo e o hex em maiusculas', () => {
      const timestamp = String(NOW_SECONDS);
      const signature = sign(timestamp, BODY).replace('sha256=', 'SHA256=').toUpperCase();

      expect(() => verifier.verify(signed({ signature }))).not.toThrow();
    });

    it.each([-300, 300])('aceita o timestamp no limite da janela (%i s)', (offset) => {
      const timestamp = String(NOW_SECONDS + offset);

      expect(() =>
        verifier.verify(signed({ timestamp, signature: sign(timestamp, BODY) })),
      ).not.toThrow();
    });

    it('aceita corpo vazio assinado', () => {
      const payload = Buffer.alloc(0);
      const timestamp = String(NOW_SECONDS);

      expect(() =>
        verifier.verify({ timestamp, signature: sign(timestamp, payload), payload }),
      ).not.toThrow();
    });
  });

  describe('headers ausentes', () => {
    it.each([
      ['sem timestamp', { timestamp: undefined }],
      ['sem assinatura', { signature: undefined }],
      ['timestamp vazio', { timestamp: '' }],
      ['assinatura vazia', { signature: '' }],
    ])('%s responde MISSING_SIGNATURE', (_case, overrides) => {
      expectRejection(signed(overrides), {
        statusCode: 401,
        code: 'MISSING_SIGNATURE',
      });
    });
  });

  describe('assinatura invalida', () => {
    it('recusa a assinatura feita com outro segredo', () => {
      const timestamp = String(NOW_SECONDS);
      const signature = sign(timestamp, BODY, 'outro-segredo-com-pelo-menos-32-caracteres');

      expectRejection(signed({ signature }), { code: 'INVALID_SIGNATURE' });
    });

    it('recusa o corpo alterado depois de assinado', () => {
      const payload = Buffer.from(BODY.toString().replace('APPROVED', 'REJECTED'));

      expectRejection(signed({ payload }), { code: 'INVALID_SIGNATURE' });
    });

    it('recusa a assinatura de outro timestamp, mesmo dentro da janela', () => {
      const signature = sign(String(NOW_SECONDS - 10), BODY);

      expectRejection(signed({ signature }), { code: 'INVALID_SIGNATURE' });
    });

    it.each([
      ['sem o prefixo sha256=', (hex: string) => hex],
      ['com outro algoritmo', (hex: string) => `sha1=${hex}`],
      ['hex mais curto', (hex: string) => `sha256=${hex.slice(0, 62)}`],
      ['hex mais longo', (hex: string) => `sha256=${hex}00`],
      ['caractere fora do hex', (hex: string) => `sha256=${hex.slice(0, 63)}z`],
    ])('recusa a assinatura %s sem lancar erro inesperado', (_case, format) => {
      const hex = sign(String(NOW_SECONDS), BODY).slice('sha256='.length);
      const webhook = signed({ signature: format(hex) });

      expect(() => verifier.verify(webhook)).toThrow(UnauthorizedError);
      expectRejection(webhook, { code: 'INVALID_SIGNATURE' });
    });
  });

  describe('janela anti-replay', () => {
    it.each([
      ['expirado', -301],
      ['no futuro alem da janela', 301],
    ])('recusa o timestamp %s', (_case, offset) => {
      const timestamp = String(NOW_SECONDS + offset);

      expectRejection(signed({ timestamp, signature: sign(timestamp, BODY) }), {
        statusCode: 401,
        code: 'EXPIRED_SIGNATURE',
      });
    });

    it.each(['abc', '1767225600.5', '-1767225600', '17672256000000000000'])(
      'recusa o timestamp mal formado %j',
      (timestamp) => {
        expectRejection(signed({ timestamp, signature: sign(timestamp, BODY) }), {
          code: 'INVALID_SIGNATURE',
        });
      },
    );
  });
});
