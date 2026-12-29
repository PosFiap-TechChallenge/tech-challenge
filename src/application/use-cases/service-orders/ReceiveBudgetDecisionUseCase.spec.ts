import { beforeEach, describe, expect, it } from 'vitest';
import type { ServiceOrder } from '../../../domain/aggregates/ServiceOrder.ts';
import { DomainError } from '../../../domain/errors/DomainError.ts';
import { makePart } from '../../../domain/test/mocks/PartMock.ts';
import { makePartRepositoryMock } from '../../../domain/test/mocks/PartRepositoryMock.ts';
import {
  FILTER_SOURCE,
  makeServiceOrderIn,
  ORDER_ID,
} from '../../../domain/test/mocks/ServiceOrderMock.ts';
import type { OrderStatus } from '../../../domain/value-objects/OrderStatus.ts';
import { NotFoundError } from '../../exceptions/AppError.ts';
import { OrderStockService } from '../../services/OrderStockService.ts';
import { makeRunnerKit } from '../../test/RunnerKit.ts';
import { PartCommandRunner } from '../parts/PartCommandRunner.ts';
import { ReceiveBudgetDecisionUseCase } from './ReceiveBudgetDecisionUseCase.ts';

describe('ReceiveBudgetDecisionUseCase', () => {
  const { unitOfWork, orderRepository, eventPublisher, runner, reset } = makeRunnerKit();
  const partRepository = makePartRepositoryMock();
  const orderStock = new OrderStockService(new PartCommandRunner(partRepository, eventPublisher));
  const useCase = new ReceiveBudgetDecisionUseCase(orderRepository, runner, orderStock);

  function current(order: () => ServiceOrder): void {
    orderRepository.findById.mockImplementation(async () => order());
  }

  function inStatus(status: OrderStatus): void {
    current(() => makeServiceOrderIn(status));
  }

  function rejected(): ServiceOrder {
    const order = makeServiceOrderIn('AWAITING_APPROVAL');
    order.rejectBudget();
    order.clearEvents();

    return order;
  }

  function stock(quantity = 10): void {
    partRepository.findById.mockImplementation(async () =>
      makePart({ id: FILTER_SOURCE.id, code: 'FLT-OLEO-01', quantity }),
    );
  }

  function publishedNames(): string[] {
    return eventPublisher.publish.mock.calls.flatMap(([events]) =>
      events.map((event) => event.name),
    );
  }

  beforeEach(() => {
    reset();
    partRepository.findById.mockReset();
    partRepository.updateAll.mockReset();
  });

  describe('orcamento aguardando aprovacao', () => {
    it('APPROVED aprova, inicia a execucao e reserva as pecas na mesma unidade de trabalho', async () => {
      inStatus('AWAITING_APPROVAL');
      stock();

      const output = await useCase.execute({ orderId: ORDER_ID, decision: 'APPROVED' });

      expect(output).toEqual({
        id: ORDER_ID,
        status: 'IN_EXECUTION',
        budget: { status: 'APPROVED', total: 171.8 },
      });
      expect(unitOfWork.run).toHaveBeenCalledOnce();
      expect(partRepository.updateAll.mock.calls[0]?.[0][0]?.reserved).toBe(2);
      expect(publishedNames()).toEqual([
        'BudgetApprovedEvent',
        'ExecutionStartedEvent',
        'PartReservedEvent',
      ]);
    });

    it('REJECTED recusa e devolve a OS ao diagnostico, sem tocar no estoque', async () => {
      inStatus('AWAITING_APPROVAL');

      const output = await useCase.execute({ orderId: ORDER_ID, decision: 'REJECTED' });

      expect(output).toEqual({
        id: ORDER_ID,
        status: 'IN_DIAGNOSIS',
        budget: { status: 'REJECTED', total: 171.8 },
      });
      expect(partRepository.findById).not.toHaveBeenCalled();
      expect(publishedNames()).toEqual(['BudgetRejectedEvent']);
    });

    it('sem saldo a aprovacao falha inteira: nada gravado, nada publicado', async () => {
      inStatus('AWAITING_APPROVAL');
      stock(1);

      await expect(
        useCase.execute({ orderId: ORDER_ID, decision: 'APPROVED' }),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
      expect(partRepository.updateAll).not.toHaveBeenCalled();
      expect(orderRepository.update).not.toHaveBeenCalled();
      expect(eventPublisher.publish).not.toHaveBeenCalled();
    });
  });

  describe('aviso repetido', () => {
    function alreadyIn(status: OrderStatus): void {
      current(() => {
        const order = makeServiceOrderIn(status);
        order.clearEvents();

        return order;
      });
    }

    it.each(['IN_EXECUTION', 'FINISHED', 'DELIVERED'] as const)(
      'APPROVED com a OS ja em %s responde o estado atual sem transacao nem gravacao',
      async (status) => {
        alreadyIn(status);

        const output = await useCase.execute({ orderId: ORDER_ID, decision: 'APPROVED' });

        expect(output).toMatchObject({ status, budget: { status: 'APPROVED' } });
        expect(unitOfWork.run).not.toHaveBeenCalled();
        expect(orderRepository.update).not.toHaveBeenCalled();
        expect(partRepository.findById).not.toHaveBeenCalled();
        expect(partRepository.updateAll).not.toHaveBeenCalled();
        expect(publishedNames()).toEqual([]);
      },
    );

    it('REJECTED com a rejeicao ja registrada responde o estado atual sem gravacao', async () => {
      current(rejected);

      const output = await useCase.execute({ orderId: ORDER_ID, decision: 'REJECTED' });

      expect(output).toMatchObject({ status: 'IN_DIAGNOSIS', budget: { status: 'REJECTED' } });
      expect(unitOfWork.run).not.toHaveBeenCalled();
      expect(orderRepository.update).not.toHaveBeenCalled();
      expect(publishedNames()).toEqual([]);
    });

    it('aviso igual aplicado por outra requisicao no meio do caminho nao reserva de novo', async () => {
      const approvedMeanwhile = makeServiceOrderIn('IN_EXECUTION');
      approvedMeanwhile.clearEvents();
      orderRepository.findById
        .mockResolvedValueOnce(makeServiceOrderIn('AWAITING_APPROVAL'))
        .mockResolvedValueOnce(approvedMeanwhile);

      const output = await useCase.execute({ orderId: ORDER_ID, decision: 'APPROVED' });

      expect(output).toMatchObject({ status: 'IN_EXECUTION', budget: { status: 'APPROVED' } });
      expect(partRepository.findById).not.toHaveBeenCalled();
      expect(partRepository.updateAll).not.toHaveBeenCalled();
      expect(publishedNames()).toEqual([]);
    });
  });

  describe('decisao invalida para o estado da OS', () => {
    it.each([
      ['REJECTED depois de aprovado', 'IN_EXECUTION', 'REJECTED'],
      ['APPROVED sem orcamento enviado', 'RECEIVED', 'APPROVED'],
      ['REJECTED em diagnostico sem orcamento', 'IN_DIAGNOSIS', 'REJECTED'],
      ['REJECTED depois de entregue', 'DELIVERED', 'REJECTED'],
    ] as const)(
      '%s responde INVALID_ORDER_TRANSITION sem gravar',
      async (_case, status, decision) => {
        inStatus(status);

        const execution = useCase.execute({ orderId: ORDER_ID, decision });

        await expect(execution).rejects.toBeInstanceOf(DomainError);
        await expect(execution).rejects.toMatchObject({ code: 'INVALID_ORDER_TRANSITION' });
        expect(orderRepository.update).not.toHaveBeenCalled();
        expect(partRepository.updateAll).not.toHaveBeenCalled();
      },
    );

    it('APPROVED depois de rejeitado responde INVALID_ORDER_TRANSITION', async () => {
      current(rejected);

      await expect(
        useCase.execute({ orderId: ORDER_ID, decision: 'APPROVED' }),
      ).rejects.toMatchObject({ code: 'INVALID_ORDER_TRANSITION' });
      expect(orderRepository.update).not.toHaveBeenCalled();
    });
  });

  it('OS inexistente responde NotFoundError', async () => {
    orderRepository.findById.mockResolvedValue(null);

    const execution = useCase.execute({ orderId: ORDER_ID, decision: 'APPROVED' });

    await expect(execution).rejects.toBeInstanceOf(NotFoundError);
    await expect(execution).rejects.toMatchObject({ message: 'Ordem de Servico nao encontrado' });
    expect(unitOfWork.run).not.toHaveBeenCalled();
    expect(orderRepository.update).not.toHaveBeenCalled();
  });
});
