import { beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../../../domain/errors/DomainError.ts';
import { makeCustomer } from '../../../domain/test/mocks/CustomerMock.ts';
import { makeCustomerRepositoryMock } from '../../../domain/test/mocks/CustomerRepositoryMock.ts';
import { makePart, PART_ID } from '../../../domain/test/mocks/PartMock.ts';
import {
  makeEventPublisherMock,
  makePartRepositoryMock,
} from '../../../domain/test/mocks/PartRepositoryMock.ts';
import { makeServiceOrderRepositoryMock } from '../../../domain/test/mocks/ServiceOrderRepositoryMock.ts';
import { makeService, SERVICE_ID } from '../../../domain/test/mocks/ServiceMock.ts';
import { makeServiceRepositoryMock } from '../../../domain/test/mocks/ServiceRepositoryMock.ts';
import { makeVehicle, VEHICLE_ID } from '../../../domain/test/mocks/VehicleMock.ts';
import { makeVehicleRepositoryMock } from '../../../domain/test/mocks/VehicleRepositoryMock.ts';
import type { CreateServiceOrderInput } from '../../dto/inputs/CreateServiceOrderInput.ts';
import { NotFoundError } from '../../exceptions/AppError.ts';
import { CreateServiceOrderUseCase } from './CreateServiceOrderUseCase.ts';

const OTHER_CUSTOMER_ID = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';

const withoutItems: CreateServiceOrderInput = {
  customerDocument: '52998224725',
  vehicle: { plate: 'ABC1D23' },
  services: [],
  parts: [],
};

const withItems: CreateServiceOrderInput = {
  ...withoutItems,
  services: [{ serviceId: SERVICE_ID }],
  parts: [{ partId: PART_ID, quantity: 2 }],
};

describe('CreateServiceOrderUseCase', () => {
  const customerRepository = makeCustomerRepositoryMock();
  const vehicleRepository = makeVehicleRepositoryMock();
  const serviceRepository = makeServiceRepositoryMock();
  const partRepository = makePartRepositoryMock();
  const orderRepository = makeServiceOrderRepositoryMock();
  const eventPublisher = makeEventPublisherMock();
  const useCase = new CreateServiceOrderUseCase(
    customerRepository,
    vehicleRepository,
    serviceRepository,
    partRepository,
    orderRepository,
    eventPublisher,
  );

  function publishedNames(): string[] {
    return eventPublisher.publish.mock.calls.flatMap(([events]) =>
      events.map((event) => event.name),
    );
  }

  async function expectNothingSaved(
    promise: Promise<unknown>,
    errorClass: typeof NotFoundError | typeof DomainError,
    error: object,
  ): Promise<void> {
    const rejection = await promise.then(
      () => null,
      (reason: unknown) => reason,
    );

    expect(rejection).toBeInstanceOf(errorClass);
    expect(rejection).toMatchObject(error);
    expect(orderRepository.create).not.toHaveBeenCalled();
    expect(eventPublisher.publish).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    customerRepository.findByDocument.mockReset();
    vehicleRepository.findByPlate.mockReset();
    vehicleRepository.create.mockReset();
    serviceRepository.findById.mockReset();
    partRepository.findById.mockReset();
    orderRepository.create.mockReset();
    eventPublisher.publish.mockReset();
    customerRepository.findByDocument.mockResolvedValue(makeCustomer());
    vehicleRepository.findByPlate.mockResolvedValue(makeVehicle());
    serviceRepository.findById.mockResolvedValue(makeService({ price: 120 }));
    partRepository.findById.mockResolvedValue(makePart({ unitPrice: 30, quantity: 10 }));
  });

  describe('abertura com cliente e veiculo cadastrados', () => {
    it('abre a OS Recebida sem itens', async () => {
      const output = await useCase.execute(withoutItems);

      expect(output).toMatchObject({ status: 'RECEIVED', vehicleId: VEHICLE_ID, total: 0 });
      expect(output.history).toHaveLength(1);
      expect(orderRepository.create).toHaveBeenCalledOnce();
      expect(publishedNames()).toEqual(['ServiceOrderCreatedEvent']);
    });

    it('identifica o cliente pelo documento e o veiculo pela placa', async () => {
      await useCase.execute({ ...withoutItems, vehicle: { plate: 'abc-1d23' } });

      expect(customerRepository.findByDocument).toHaveBeenCalledWith(
        expect.objectContaining({ value: '52998224725' }),
      );
      expect(vehicleRepository.findByPlate).toHaveBeenCalledWith(
        expect.objectContaining({ value: 'ABC1D23' }),
      );
    });

    it('inclui os servicos e as pecas informados, com os precos do catalogo e do estoque', async () => {
      const output = await useCase.execute(withItems);

      expect(output.serviceItems).toMatchObject([{ serviceId: SERVICE_ID, price: 120 }]);
      expect(output.partItems).toMatchObject([
        { partId: PART_ID, quantity: 2, unitPrice: 30, total: 60 },
      ]);
      expect(output.total).toBe(180);
      expect(orderRepository.create.mock.calls[0]?.[0].serviceItems).toHaveLength(1);
      expect(orderRepository.create.mock.calls[0]?.[0].partItems).toHaveLength(1);
    });

    it('publica os eventos da OS e dos itens so depois de gravar', async () => {
      orderRepository.create.mockImplementation(async () => {
        expect(eventPublisher.publish).not.toHaveBeenCalled();
      });

      await useCase.execute(withItems);

      expect(publishedNames()).toEqual([
        'ServiceOrderCreatedEvent',
        'ServiceAddedEvent',
        'PartAddedEvent',
      ]);
    });

    it('soma a quantidade da peca repetida na lista', async () => {
      const output = await useCase.execute({
        ...withoutItems,
        parts: [
          { partId: PART_ID, quantity: 1 },
          { partId: PART_ID, quantity: 3 },
        ],
      });

      expect(output.partItems).toMatchObject([{ partId: PART_ID, quantity: 4 }]);
    });

    it('nao reserva nem altera o estoque na abertura', async () => {
      await useCase.execute(withItems);

      expect(partRepository.updateAll).not.toHaveBeenCalled();
      expect(partRepository.update).not.toHaveBeenCalled();
    });

    it('nunca cadastra veiculo na abertura', async () => {
      await useCase.execute(withItems);

      expect(vehicleRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('referencias invalidas nao gravam nada', () => {
    it('cliente nao cadastrado', async () => {
      customerRepository.findByDocument.mockResolvedValue(null);

      await expectNothingSaved(useCase.execute(withItems), NotFoundError, {
        message: 'Cliente nao encontrado',
      });
      expect(vehicleRepository.findByPlate).not.toHaveBeenCalled();
    });

    it('veiculo nao cadastrado, sem cadastra-lo', async () => {
      vehicleRepository.findByPlate.mockResolvedValue(null);

      await expectNothingSaved(useCase.execute(withItems), NotFoundError, {
        message: 'Veiculo nao encontrado',
      });
      expect(vehicleRepository.create).not.toHaveBeenCalled();
    });

    it('veiculo de outro cliente', async () => {
      vehicleRepository.findByPlate.mockResolvedValue(
        makeVehicle({ customerId: OTHER_CUSTOMER_ID }),
      );

      await expectNothingSaved(useCase.execute(withItems), DomainError, {
        code: 'VEHICLE_OWNED_BY_ANOTHER_CUSTOMER',
      });
    });

    it('servico fora do catalogo', async () => {
      serviceRepository.findById.mockResolvedValue(null);

      await expectNothingSaved(useCase.execute(withItems), NotFoundError, {
        message: 'Servico nao encontrado',
      });
    });

    it('peca fora do estoque', async () => {
      partRepository.findById.mockResolvedValue(null);

      await expectNothingSaved(useCase.execute(withItems), NotFoundError, {
        message: 'Peca nao encontrado',
      });
    });

    it('servico repetido na lista', async () => {
      await expectNothingSaved(
        useCase.execute({
          ...withoutItems,
          services: [{ serviceId: SERVICE_ID }, { serviceId: SERVICE_ID }],
        }),
        DomainError,
        {
          code: 'SERVICE_ALREADY_IN_ORDER',
        },
      );
    });
  });

  describe('estoque disponivel', () => {
    it('bloqueia quando o disponivel nao cobre a quantidade pedida', async () => {
      partRepository.findById.mockResolvedValue(makePart({ quantity: 10, reserved: 9 }));

      await expectNothingSaved(useCase.execute(withItems), DomainError, {
        code: 'INSUFFICIENT_STOCK',
      });
    });

    it('confere a soma da peca repetida contra o disponivel', async () => {
      partRepository.findById.mockResolvedValue(makePart({ quantity: 3 }));

      await expectNothingSaved(
        useCase.execute({
          ...withoutItems,
          parts: [
            { partId: PART_ID, quantity: 2 },
            { partId: PART_ID, quantity: 2 },
          ],
        }),
        DomainError,
        {
          code: 'INSUFFICIENT_STOCK',
        },
      );
    });

    it('aceita pedir exatamente o disponivel', async () => {
      partRepository.findById.mockResolvedValue(makePart({ quantity: 3, reserved: 1 }));

      const output = await useCase.execute({
        ...withoutItems,
        parts: [{ partId: PART_ID, quantity: 2 }],
      });

      expect(output.partItems).toMatchObject([{ quantity: 2 }]);
    });
  });

  it('nao publica eventos quando a gravacao da OS falha', async () => {
    orderRepository.create.mockRejectedValue(new Error('conexao perdida'));

    await expect(useCase.execute(withItems)).rejects.toThrow('conexao perdida');
    expect(eventPublisher.publish).not.toHaveBeenCalled();
  });
});
