import { serviceOrderSchema } from '../../../domain/schemas/ServiceOrderSchema.ts';
import { BUDGET_DECISIONS } from '../../../domain/value-objects/BudgetStatus.ts';
import { z } from '../Zod.ts';

export const budgetDecisionInputSchema = z
  .object({
    orderId: serviceOrderSchema.shape.id.describe('OS com o orcamento enviado ao cliente'),
    decision: z.enum(BUDGET_DECISIONS).describe('Decisao do cliente sobre o orcamento'),
  })
  .openapi('BudgetDecisionInput', {
    description: 'Aviso externo de aprovacao ou recusa do orcamento',
    example: { orderId: '4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b', decision: 'APPROVED' },
  });

export type BudgetDecisionInput = z.infer<typeof budgetDecisionInputSchema>;
