import { inject, injectable } from 'inversify';
import type { ServiceOrder, ServiceOrderId } from '../../../domain/aggregates/ServiceOrder.ts';
import type { ServiceOrderRepository } from '../../../domain/repositories/ServiceOrderRepository.ts';
import type { BudgetDecision } from '../../../domain/value-objects/BudgetStatus.ts';
import type { BudgetDecisionOutput } from '../../dto/outputs/BudgetDecisionOutput.ts';
import { TYPES } from '../../dto/Types.ts';
import { NotFoundError } from '../../exceptions/AppError.ts';
import type { OrderStockService } from '../../services/OrderStockService.ts';
import type {
  EventSource,
  ServiceOrderCommandRunner,
} from '../../services/ServiceOrderCommandRunner.ts';

export type ReceiveBudgetDecisionCommand = {
  orderId: ServiceOrderId;
  decision: BudgetDecision;
};

/**
 * Idempotente: sistemas externos reenviam avisos, e a decisao ja aplicada devolve o
 * estado atual sem abrir transacao. Dentro da transacao a regra e conferida de novo,
 * para o aviso igual que outra requisicao aplicou no meio do caminho.
 */
@injectable()
export class ReceiveBudgetDecisionUseCase {
  constructor(
    @inject(TYPES.ServiceOrderRepository)
    private readonly orderRepository: ServiceOrderRepository,
    @inject(TYPES.ServiceOrderCommandRunner)
    private readonly commandRunner: ServiceOrderCommandRunner,
    @inject(TYPES.OrderStockService)
    private readonly orderStockService: OrderStockService,
  ) {}

  async execute({
    orderId,
    decision,
  }: ReceiveBudgetDecisionCommand): Promise<BudgetDecisionOutput> {
    const current = await this.orderRepository.findById(orderId);

    if (!current) {
      throw new NotFoundError('Ordem de Servico');
    }

    if (current.hasBudgetDecision(decision)) {
      return this.toOutput(current);
    }

    const order = await this.commandRunner.run(orderId, (target) => this.decide(target, decision));

    return this.toOutput(order);
  }

  private async decide(
    order: ServiceOrder,
    decision: BudgetDecision,
  ): Promise<readonly EventSource[]> {
    if (order.hasBudgetDecision(decision)) {
      return [];
    }

    if (decision === 'REJECTED') {
      order.rejectBudget();

      return [];
    }

    order.approveBudget();

    return this.orderStockService.reserve(order);
  }

  private toOutput(order: ServiceOrder): BudgetDecisionOutput {
    return {
      id: order.id,
      status: order.status,
      budget: order.budget && { status: order.budget.status, total: order.budget.total.value },
    };
  }
}
