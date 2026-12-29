import { serviceOrderSchema } from '../../../domain/schemas/ServiceOrderSchema.ts';
import { z } from '../Zod.ts';
import { budgetOutputSchema } from './ServiceOrderOutput.ts';

/** Resposta ao sistema externo: so o estado da OS e do orcamento, sem dados do cliente. */
export const budgetDecisionOutputSchema = z
  .object({
    id: serviceOrderSchema.shape.id,
    status: serviceOrderSchema.shape.status,
    budget: budgetOutputSchema.pick({ status: true, total: true }).nullable(),
  })
  .openapi('BudgetDecisionOutput');

export type BudgetDecisionOutput = z.infer<typeof budgetDecisionOutputSchema>;
