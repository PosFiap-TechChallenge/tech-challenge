import { beforeEach, describe, expect, it } from 'vitest';
import {
  makeServiceOrder,
  makeServiceOrderIn,
} from '../../../domain/test/mocks/ServiceOrderMock.ts';
import { makeServiceOrderRepositoryMock } from '../../../domain/test/mocks/ServiceOrderRepositoryMock.ts';
import { ACTIVE_ORDER_STATUSES } from '../../../domain/value-objects/OrderStatus.ts';
import { ListServiceOrdersUseCase } from './ListServiceOrdersUseCase.ts';

describe('ListServiceOrdersUseCase', () => {
  const orderRepository = makeServiceOrderRepositoryMock();
  const useCase = new ListServiceOrdersUseCase(orderRepository);

  beforeEach(() => {
    orderRepository.list.mockReset();
    orderRepository.list.mockResolvedValue({ items: [], total: 0 });
  });

  it('sem filtro de status consulta so as OS ativas, na prioridade da listagem', async () => {
    await useCase.execute({ page: 1, pageSize: 20 });

    expect(orderRepository.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      statuses: ACTIVE_ORDER_STATUSES,
      customerId: undefined,
    });
  });

  it('com status=FINISHED consulta so as finalizadas', async () => {
    await useCase.execute({ page: 1, pageSize: 20, status: 'FINISHED' });

    expect(orderRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({ statuses: ['FINISHED'] }),
    );
  });

  it('repassa status, cliente e pagina juntos', async () => {
    const customerId = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';

    await useCase.execute({ page: 3, pageSize: 5, status: 'RECEIVED', customerId });

    expect(orderRepository.list).toHaveBeenCalledWith({
      page: 3,
      pageSize: 5,
      statuses: ['RECEIVED'],
      customerId,
    });
  });

  it('retorna resumos na ordem do repositorio com os metadados de paginacao', async () => {
    orderRepository.list.mockResolvedValue({
      items: [makeServiceOrderIn('AWAITING_APPROVAL'), makeServiceOrder()],
      total: 45,
    });

    const output = await useCase.execute({ page: 2, pageSize: 20 });

    expect(output).toMatchObject({ page: 2, pageSize: 20, total: 45, totalPages: 3 });
    expect(output.items.map((item) => [item.status, item.total])).toEqual([
      ['AWAITING_APPROVAL', 171.8],
      ['RECEIVED', 0],
    ]);
    expect(output.items[0]).not.toHaveProperty('serviceItems');
  });

  it.each([
    [0, 20, 0],
    [40, 20, 2],
    [41, 20, 3],
    [1, 100, 1],
  ])('total %i com pagina de %i da %i paginas', async (total, pageSize, totalPages) => {
    orderRepository.list.mockResolvedValue({ items: [], total });

    const output = await useCase.execute({ page: 1, pageSize });

    expect(output.totalPages).toBe(totalPages);
  });
});
