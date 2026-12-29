import { createHmac } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Express } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TYPES } from '../../../application/dto/Types.ts';
import type { UserId } from '../../../domain/aggregates/User.ts';
import type { TokenProvider } from '../../../domain/providers/TokenProvider.ts';
import { UserRole } from '../../../domain/value-objects/UserRole.ts';
import { resetDatabase } from '../../database/testing/resetDatabase.ts';
import { container } from '../../di/Container.ts';
import { env } from '../../env/Env.ts';
import { createApp } from '../../server/app.ts';

const prisma = container.get<PrismaClient>(TYPES.PrismaClient);

const WEBHOOK_PATH = '/webhooks/budget-decision';
const CPF = '529.982.247-25';
const vehicle = { plate: 'ABC-1D23', brand: 'Fiat', model: 'Argo', year: 2022 };
const filter = {
  code: 'FILTRO-01',
  name: 'Filtro de oleo',
  type: 'PART',
  unit: 'UN',
  unitPrice: 25.9,
  initialQuantity: 3,
  minimumStock: 1,
};

type Headers = Record<string, string>;

function nowSeconds(): string {
  return String(Math.floor(Date.now() / 1000));
}

function signatureHeaders(
  body: string,
  timestamp = nowSeconds(),
  secret = env.BUDGET_WEBHOOK_SECRET,
): Headers {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

  return { 'X-Webhook-Timestamp': timestamp, 'X-Webhook-Signature': `sha256=${digest}` };
}

describe('Webhook de decisao do orcamento (HTTP + PostgreSQL)', () => {
  let app: Express;
  let admin: TestAgent;
  let attendant: TestAgent;
  let mechanic: TestAgent;
  let filterId: string;
  let serviceId: string;

  async function agentFor(role: UserRole): Promise<TestAgent> {
    const { accessToken } = await container.get<TokenProvider>(TYPES.TokenProvider).sign({
      sub: '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b' as UserId,
      email: `${role.toLowerCase()}@oficina.com`,
      role,
    });

    return request.agent(app).set('Authorization', `Bearer ${accessToken}`);
  }

  async function created(response: request.Test): Promise<string> {
    const { body } = await response.expect(201);

    return z.uuid().parse(body.id);
  }

  /** OS com um servico e 2 filtros, orcamento enviado ao cliente. */
  async function awaitingApproval(): Promise<string> {
    const orderId = await created(
      attendant.post('/service-orders').send({ customerDocument: CPF, vehicle }),
    );

    await mechanic.post(`/service-orders/${orderId}/services`).send({ serviceId }).expect(201);
    await mechanic
      .post(`/service-orders/${orderId}/parts`)
      .send({ partId: filterId, quantity: 2 })
      .expect(201);
    await mechanic.post(`/service-orders/${orderId}/diagnosis`).expect(200);
    await attendant.post(`/service-orders/${orderId}/budget/send`).expect(200);

    return orderId;
  }

  function notify(body: string, headers: Headers = signatureHeaders(body)): request.Test {
    return request(app)
      .post(WEBHOOK_PATH)
      .set('Content-Type', 'application/json')
      .set(headers)
      .send(body);
  }

  function decision(orderId: string, value: 'APPROVED' | 'REJECTED'): string {
    return JSON.stringify({ orderId, decision: value });
  }

  async function orderStatus(orderId: string): Promise<{ status: string; budget: unknown }> {
    return (await attendant.get(`/service-orders/${orderId}`).expect(200)).body;
  }

  async function storedVersion(orderId: string): Promise<number> {
    const record = await prisma.serviceOrder.findUniqueOrThrow({ where: { id: orderId } });

    return record.version;
  }

  async function reserved(): Promise<number> {
    return (await admin.get(`/parts/${filterId}`).expect(200)).body.reserved;
  }

  beforeAll(async () => {
    app = createApp(container);
    admin = await agentFor(UserRole.ADMIN);
    attendant = await agentFor(UserRole.ATTENDANT);
    mechanic = await agentFor(UserRole.MECHANIC);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await created(attendant.post('/customers').send({ name: 'Joao da Silva', document: CPF }));
    filterId = await created(admin.post('/parts').send(filter));
    serviceId = await created(
      admin.post('/services').send({ name: 'Troca de oleo', price: 120, estimatedMinutes: 45 }),
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('aprovacao assinada, sem JWT, inicia a execucao e reserva as pecas no banco', async () => {
    const orderId = await awaitingApproval();

    const response = await notify(decision(orderId, 'APPROVED')).expect(200);

    expect(response.body).toEqual({
      id: orderId,
      status: 'IN_EXECUTION',
      budget: { status: 'APPROVED', total: 171.8 },
    });
    expect(response.body).not.toHaveProperty('customerId');
    expect(await reserved()).toBe(2);
  });

  it('recusa assinada devolve a OS ao diagnostico sem reservar', async () => {
    const orderId = await awaitingApproval();

    const response = await notify(decision(orderId, 'REJECTED')).expect(200);

    expect(response.body).toMatchObject({ status: 'IN_DIAGNOSIS', budget: { status: 'REJECTED' } });
    expect(await reserved()).toBe(0);
  });

  it('reenvio da mesma aprovacao responde 200 sem reservar nem gravar a OS de novo', async () => {
    const orderId = await awaitingApproval();
    const body = decision(orderId, 'APPROVED');
    await notify(body).expect(200);
    const versionAfterApproval = await storedVersion(orderId);

    const again = await notify(body).expect(200);
    const history = (await attendant.get(`/service-orders/${orderId}`).expect(200)).body.history;

    expect(again.body).toMatchObject({ status: 'IN_EXECUTION', budget: { status: 'APPROVED' } });
    expect(await reserved()).toBe(2);
    expect(await storedVersion(orderId)).toBe(versionAfterApproval);
    expect(
      history.filter((change: { status: string }) => change.status === 'IN_EXECUTION'),
    ).toHaveLength(1);
  });

  it('reenvio da mesma recusa responde 200 sem gravar a OS de novo', async () => {
    const orderId = await awaitingApproval();
    const body = decision(orderId, 'REJECTED');
    await notify(body).expect(200);
    const versionAfterRejection = await storedVersion(orderId);

    const again = await notify(body).expect(200);

    expect(again.body).toMatchObject({ status: 'IN_DIAGNOSIS', budget: { status: 'REJECTED' } });
    expect(await storedVersion(orderId)).toBe(versionAfterRejection);
  });

  it('decisao contraria a ja registrada responde 422 e nada muda', async () => {
    const orderId = await awaitingApproval();
    await notify(decision(orderId, 'APPROVED')).expect(200);

    const response = await notify(decision(orderId, 'REJECTED'));

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('INVALID_ORDER_TRANSITION');
    expect(await orderStatus(orderId)).toMatchObject({ status: 'IN_EXECUTION' });
  });

  it('sem saldo a aprovacao responde 422 e a OS continua aguardando aprovacao', async () => {
    const first = await awaitingApproval();
    const second = await awaitingApproval();
    await notify(decision(first, 'APPROVED')).expect(200);

    const response = await notify(decision(second, 'APPROVED'));

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await orderStatus(second)).toMatchObject({ status: 'AWAITING_APPROVAL' });
    expect(await reserved()).toBe(2);
  });

  it('OS inexistente responde 404', async () => {
    const response = await notify(decision('9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d', 'APPROVED'));

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Ordem de Servico nao encontrado',
    });
  });

  describe('assinatura', () => {
    it.each([
      ['sem os headers', (_body: string): Headers => ({})],
      ['sem a assinatura', (): Headers => ({ 'X-Webhook-Timestamp': nowSeconds() })],
      [
        'assinada com outro segredo',
        (body: string) =>
          signatureHeaders(body, nowSeconds(), 'outro-segredo-com-pelo-menos-32-caracteres'),
      ],
      [
        'com timestamp expirado',
        (body: string) => signatureHeaders(body, String(Number(nowSeconds()) - 301)),
      ],
      [
        'com corpo alterado depois de assinado',
        (body: string) => signatureHeaders(body.replace('APPROVED', 'REJECTED')),
      ],
    ])('%s responde 401 e a OS nao muda', async (_case, headersFor) => {
      const orderId = await awaitingApproval();
      const body = decision(orderId, 'APPROVED');

      const response = await notify(body, headersFor(body));

      expect(response.status).toBe(401);
      expect(await orderStatus(orderId)).toMatchObject({ status: 'AWAITING_APPROVAL' });
      expect(await reserved()).toBe(0);
    });

    it('JWT valido nao substitui a assinatura', async () => {
      const orderId = await awaitingApproval();

      const response = await attendant
        .post(WEBHOOK_PATH)
        .set('Content-Type', 'application/json')
        .send(decision(orderId, 'APPROVED'));

      expect(response.status).toBe(401);
    });
  });

  it.each([
    [
      'decisao desconhecida',
      '{"orderId":"9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d","decision":"MAYBE"}',
    ],
    ['orderId que nao e uuid', '{"orderId":"123","decision":"APPROVED"}'],
    ['corpo vazio', '{}'],
  ])('%s com assinatura valida responde 400', async (_case, body) => {
    const response = await notify(body);

    expect(response.status).toBe(400);
  });

  it('as rotas da oficina com JWT continuam aprovando', async () => {
    const orderId = await awaitingApproval();

    await attendant.post(`/service-orders/${orderId}/budget/approve`).expect(200);

    expect(await reserved()).toBe(2);
  });
});
