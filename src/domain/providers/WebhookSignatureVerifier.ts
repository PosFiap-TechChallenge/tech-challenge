/** Aviso recebido de um sistema externo, com os headers de assinatura e o corpo exatamente como chegou. */
export type SignedWebhook = {
  timestamp: string | undefined;
  signature: string | undefined;
  payload: Uint8Array;
};

export interface WebhookSignatureVerifier {
  /**
   * Rejeita com UnauthorizedError quando faltam os headers, quando a assinatura nao
   * corresponde ao corpo e ao timestamp ou quando o timestamp esta fora da janela.
   */
  verify(webhook: SignedWebhook): void;
}
