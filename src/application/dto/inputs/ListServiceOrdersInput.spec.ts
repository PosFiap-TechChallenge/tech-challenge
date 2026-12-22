import { describe, expect, it } from 'vitest';
import {
  listServiceOrdersInputSchema,
  SERVICE_ORDERS_DEFAULT_PAGE_SIZE,
  SERVICE_ORDERS_MAX_PAGE_SIZE,
} from './ListServiceOrdersInput.ts';

describe('listServiceOrdersInputSchema', () => {
  it('sem parametros usa a primeira pagina, o tamanho padrao e nenhum status', () => {
    expect(listServiceOrdersInputSchema.parse({})).toEqual({
      page: 1,
      pageSize: SERVICE_ORDERS_DEFAULT_PAGE_SIZE,
    });
  });

  it.each(['IN_EXECUTION', 'AWAITING_APPROVAL', 'IN_DIAGNOSIS', 'RECEIVED', 'FINISHED'])(
    'aceita o filtro explicito status=%s',
    (status) => {
      expect(listServiceOrdersInputSchema.parse({ status }).status).toBe(status);
    },
  );

  it.each(['DELIVERED', 'foo', 'finished', ''])('recusa status=%j', (status) => {
    expect(listServiceOrdersInputSchema.safeParse({ status }).success).toBe(false);
  });

  it.each([
    { page: '0' },
    { page: '-1' },
    { pageSize: '0' },
    { pageSize: String(SERVICE_ORDERS_MAX_PAGE_SIZE + 1) },
    { customerId: 'nao-e-uuid' },
  ])('recusa paginacao ou cliente invalidos: %j', (query) => {
    expect(listServiceOrdersInputSchema.safeParse(query).success).toBe(false);
  });

  it('aceita o tamanho maximo de pagina', () => {
    const parsed = listServiceOrdersInputSchema.parse({
      pageSize: String(SERVICE_ORDERS_MAX_PAGE_SIZE),
    });

    expect(parsed.pageSize).toBe(SERVICE_ORDERS_MAX_PAGE_SIZE);
  });
});
