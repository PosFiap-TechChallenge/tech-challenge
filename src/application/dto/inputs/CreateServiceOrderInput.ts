import { taxDocumentSchema } from '../../../domain/schemas/TaxDocumentSchema.ts';
import { vehicleSchema } from '../../../domain/schemas/VehicleSchema.ts';
import { z } from '../Zod.ts';
import { addOrderPartInputSchema, addOrderServiceInputSchema } from './ServiceOrderItemInputs.ts';

export const SERVICE_ORDER_MAX_ITEMS = 50;

export const createServiceOrderInputSchema = z
  .object({
    customerDocument: taxDocumentSchema().describe(
      'CPF ou CNPJ de um cliente ja cadastrado, com ou sem mascara',
    ),
    vehicle: z.object({
      plate: vehicleSchema.shape.plate.describe('Placa de um veiculo ja cadastrado do cliente'),
    }),
    services: z
      .array(addOrderServiceInputSchema)
      .max(SERVICE_ORDER_MAX_ITEMS)
      .default([])
      .describe('Servicos do catalogo, referenciados pelo id'),
    parts: z
      .array(addOrderPartInputSchema)
      .max(SERVICE_ORDER_MAX_ITEMS)
      .default([])
      .describe(
        'Pecas e insumos do estoque, referenciados pelo id; repetidos tem a quantidade somada',
      ),
  })
  .openapi('CreateServiceOrderInput', {
    description:
      'Cliente e veiculo devem estar cadastrados antes da abertura e sao identificados por ' +
      'CPF/CNPJ e placa. Servicos e pecas sao referenciados pelo id, com os precos copiados ' +
      'do catalogo e do estoque',
    example: {
      customerDocument: '529.982.247-25',
      vehicle: { plate: 'ABC1D23' },
      services: [{ serviceId: '5b4a3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d' }],
      parts: [{ partId: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f', quantity: 2 }],
    },
  });

export type CreateServiceOrderInput = z.infer<typeof createServiceOrderInputSchema>;
