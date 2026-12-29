import type { Request, Response } from 'express';
import { inject, injectable } from 'inversify';
import { budgetDecisionInputSchema } from '../../../application/dto/inputs/BudgetDecisionInput.ts';
import { TYPES } from '../../../application/dto/Types.ts';
import type { ReceiveBudgetDecisionUseCase } from '../../../application/use-cases/service-orders/ReceiveBudgetDecisionUseCase.ts';
import type { ServiceOrderId } from '../../../domain/aggregates/ServiceOrder.ts';
import { Route } from '../routing/Route.ts';

export const WEBHOOKS_PREFIX = '/webhooks';

/** Sem JWT: a rota fica atras do WebhookSignatureMiddleware, montado em `/webhooks`. */
@injectable()
export class BudgetWebhookController {
  constructor(
    @inject(TYPES.ReceiveBudgetDecisionUseCase)
    private readonly receiveBudgetDecisionUseCase: ReceiveBudgetDecisionUseCase,
  ) {}

  @Route('post', `${WEBHOOKS_PREFIX}/budget-decision`)
  async receive(req: Request, res: Response): Promise<void> {
    const { orderId, decision } = budgetDecisionInputSchema.parse(req.body);

    const output = await this.receiveBudgetDecisionUseCase.execute({
      orderId: orderId as ServiceOrderId,
      decision,
    });

    res.status(200).json(output);
  }
}
