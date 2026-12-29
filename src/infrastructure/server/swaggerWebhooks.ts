import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { budgetDecisionInputSchema } from '../../application/dto/inputs/BudgetDecisionInput.ts';
import { z } from '../../application/dto/Zod.ts';
import { budgetDecisionOutputSchema } from '../../application/dto/outputs/BudgetDecisionOutput.ts';
import {
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from '../http/middlewares/WebhookSignatureMiddleware.ts';

const WEBHOOKS_TAG = 'Webhooks';

const signatureHeadersSchema = z.object({
  [WEBHOOK_TIMESTAMP_HEADER]: z
    .string()
    .regex(/^\d+$/)
    .openapi({ description: 'Momento do envio em segundos Unix', example: '1767225600' }),
  [WEBHOOK_SIGNATURE_HEADER]: z.string().openapi({
    description: 'sha256=<hex> com o HMAC-SHA256 de "<timestamp>.<corpo bruto>"',
    example: 'sha256=3f1c...e9a0',
  }),
});

export function registerWebhookPaths(registry: OpenAPIRegistry): void {
  const output = registry.register('BudgetDecisionOutput', budgetDecisionOutputSchema);

  registry.registerPath({
    method: 'post',
    path: '/webhooks/budget-decision',
    tags: [WEBHOOKS_TAG],
    summary: 'Recebe de um sistema externo a aprovacao ou a recusa do orcamento pelo cliente',
    description:
      'Nao usa JWT: a autenticacao e a assinatura HMAC-SHA256, com o segredo compartilhado ' +
      'BUDGET_WEBHOOK_SECRET, sobre "<X-Webhook-Timestamp>.<corpo exatamente como enviado>". ' +
      'O timestamp so vale dentro da janela de BUDGET_WEBHOOK_TOLERANCE_SECONDS (padrao 300 s). ' +
      'APPROVED inicia a execucao e reserva as pecas na mesma transacao; REJECTED devolve a OS ' +
      'ao diagnostico. Reenviar a mesma decisao responde 200 com o estado atual, sem efeito ' +
      'repetido. A resposta traz so o estado da OS e do orcamento, sem dados do cliente.',
    request: {
      headers: signatureHeadersSchema,
      body: { content: { 'application/json': { schema: budgetDecisionInputSchema } } },
    },
    responses: {
      200: {
        description: 'Decisao aplicada, ou ja aplicada antes (reenvio)',
        content: { 'application/json': { schema: output } },
      },
      400: { description: 'Corpo invalido' },
      401: {
        description:
          'Assinatura ausente (MISSING_SIGNATURE), invalida (INVALID_SIGNATURE) ou fora da janela (EXPIRED_SIGNATURE)',
      },
      404: { description: 'Ordem de Servico nao encontrada' },
      422: {
        description:
          'Decisao contraria a ja registrada ou OS fora de Aguardando aprovacao (INVALID_ORDER_TRANSITION), ou estoque insuficiente na aprovacao (INSUFFICIENT_STOCK)',
      },
    },
  });
}
