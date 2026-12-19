import { inject, injectable } from 'inversify';
import type { Customer } from '../../../domain/aggregates/Customer.ts';
import type { PartId } from '../../../domain/aggregates/Part.ts';
import type { ServiceId } from '../../../domain/aggregates/Service.ts';
import { ServiceOrder } from '../../../domain/aggregates/ServiceOrder.ts';
import type { Vehicle } from '../../../domain/aggregates/Vehicle.ts';
import { DomainError } from '../../../domain/errors/DomainError.ts';
import type { EventPublisher } from '../../../domain/providers/EventPublisher.ts';
import type { CustomerRepository } from '../../../domain/repositories/CustomerRepository.ts';
import type { PartRepository } from '../../../domain/repositories/PartRepository.ts';
import type { ServiceOrderRepository } from '../../../domain/repositories/ServiceOrderRepository.ts';
import type { ServiceRepository } from '../../../domain/repositories/ServiceRepository.ts';
import type { VehicleRepository } from '../../../domain/repositories/VehicleRepository.ts';
import { LicensePlate } from '../../../domain/value-objects/LicensePlate.ts';
import { TaxDocument } from '../../../domain/value-objects/TaxDocument.ts';
import type { CreateServiceOrderInput } from '../../dto/inputs/CreateServiceOrderInput.ts';
import type { ServiceOrderOutput } from '../../dto/outputs/ServiceOrderOutput.ts';
import { TYPES } from '../../dto/Types.ts';
import { NotFoundError } from '../../exceptions/AppError.ts';
import { ServiceOrderResponseMapper } from '../../mappers/ServiceOrderResponseMapper.ts';

/**
 * Abrir a OS: cliente e veiculo ja cadastrados, identificados por CPF/CNPJ e placa, e os
 * servicos e pecas referenciados pelo id. Toda referencia e validada antes de gravar, e a
 * OS e gravada com os itens numa unica operacao: qualquer falha nao deixa nada no banco.
 */
@injectable()
export class CreateServiceOrderUseCase {
  constructor(
    @inject(TYPES.CustomerRepository)
    private readonly customerRepository: CustomerRepository,
    @inject(TYPES.VehicleRepository)
    private readonly vehicleRepository: VehicleRepository,
    @inject(TYPES.ServiceRepository)
    private readonly serviceRepository: ServiceRepository,
    @inject(TYPES.PartRepository)
    private readonly partRepository: PartRepository,
    @inject(TYPES.ServiceOrderRepository)
    private readonly orderRepository: ServiceOrderRepository,
    @inject(TYPES.EventPublisher)
    private readonly eventPublisher: EventPublisher,
  ) {}

  async execute(input: CreateServiceOrderInput): Promise<ServiceOrderOutput> {
    const customer = await this.requireCustomer(input.customerDocument);
    const vehicle = await this.requireVehicleOf(customer, input.vehicle.plate);

    const order = ServiceOrder.create({ customerId: customer.id, vehicleId: vehicle.id });

    await this.addServices(order, input.services);
    await this.addParts(order, input.parts);

    await this.orderRepository.create(order);

    await this.eventPublisher.publish(order.raisedEvents);

    return ServiceOrderResponseMapper.toResponse(order);
  }

  private async requireCustomer(document: string): Promise<Customer> {
    const customer = await this.customerRepository.findByDocument(TaxDocument.create(document));

    if (!customer) {
      throw new NotFoundError('Cliente');
    }

    return customer;
  }

  private async requireVehicleOf(customer: Customer, plate: string): Promise<Vehicle> {
    const vehicle = await this.vehicleRepository.findByPlate(LicensePlate.create(plate));

    if (!vehicle) {
      throw new NotFoundError('Veiculo');
    }

    if (vehicle.customerId !== customer.id) {
      throw new DomainError(
        'Veiculo pertence a outro cliente',
        'VEHICLE_OWNED_BY_ANOTHER_CUSTOMER',
      );
    }

    return vehicle;
  }

  private async addServices(
    order: ServiceOrder,
    services: CreateServiceOrderInput['services'],
  ): Promise<void> {
    for (const { serviceId } of services) {
      const service = await this.serviceRepository.findById(serviceId as ServiceId);

      if (!service) {
        throw new NotFoundError('Servico');
      }

      order.addService(service.toData());
    }
  }

  /** Peca repetida tem a quantidade somada, e o disponivel e conferido contra o total pedido. */
  private async addParts(
    order: ServiceOrder,
    parts: CreateServiceOrderInput['parts'],
  ): Promise<void> {
    for (const { partId, quantity } of parts) {
      const part = await this.partRepository.findById(partId as PartId);

      if (!part) {
        throw new NotFoundError('Peca');
      }

      order.addPart(part.toData(), quantity);

      part.assertAvailable(order.requestedQuantity(part.id));
    }
  }
}
