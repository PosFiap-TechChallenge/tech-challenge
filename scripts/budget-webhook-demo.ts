import { createHmac, randomInt } from 'node:crypto';

/**
 * Exercita POST /webhooks/budget-decision contra a API rodando, como faria um sistema
 * externo: so HTTP, sem importar nada da aplicacao. Cria os proprios dados com valores
 * aleatorios, entao pode rodar varias vezes no mesmo banco. Sai com codigo 1 se algum
 * caso falhar.
 */

type ApiResponse = { status: number; body: unknown };

type CallOptions = { token?: string; body?: unknown; rawBody?: string; headers?: HeaderMap };

type HeaderMap = Record<string, string>;

type Check = { name: string; passed: boolean; detail: string };

const WEBHOOK_PATH = '/webhooks/budget-decision';
const UNKNOWN_ORDER_ID = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';
const FOREIGN_SECRET = 'segredo-que-o-sistema-externo-nao-conhece-1234';

const env = {
  baseUrl: process.env['DEMO_BASE_URL'] ?? `http://localhost:${process.env['PORT'] ?? '3000'}`,
  secret: required('BUDGET_WEBHOOK_SECRET'),
  toleranceSeconds: Number(process.env['BUDGET_WEBHOOK_TOLERANCE_SECONDS'] ?? '300'),
  adminEmail: required('ADMIN_EMAIL'),
  adminPassword: required('ADMIN_PASSWORD'),
};

const checks: Check[] = [];

function required(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Defina ${name} no .env antes de rodar a demonstracao`);
  }

  return value;
}

function print(line = ''): void {
  process.stdout.write(`${line}\n`);
}

function field(value: unknown, ...path: string[]): unknown {
  let current = value;

  for (const key of path) {
    if (typeof current !== 'object' || current === null || !(key in current)) {
      return undefined;
    }

    current = Reflect.get(current, key);
  }

  return current;
}

function text(value: unknown, ...path: string[]): string {
  const found = field(value, ...path);

  return typeof found === 'string' || typeof found === 'number' ? String(found) : '';
}

async function call(method: string, path: string, options: CallOptions = {}): Promise<ApiResponse> {
  const headers: HeaderMap = { 'Content-Type': 'application/json', ...options.headers };

  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const payload =
    options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  const response = await fetch(`${env.baseUrl}${path}`, { method, headers, body: payload ?? null });
  const raw = await response.text();

  return { status: response.status, body: raw ? JSON.parse(raw) : null };
}

async function expectStatus(
  response: Promise<ApiResponse>,
  status: number,
  step: string,
): Promise<unknown> {
  const { status: received, body } = await response;

  if (received !== status) {
    throw new Error(`${step}: esperado ${status}, recebido ${received} ${JSON.stringify(body)}`);
  }

  return body;
}

function randomCpf(): string {
  const digits = Array.from({ length: 9 }, () => randomInt(10));

  for (const length of [9, 10]) {
    const sum = digits
      .slice(0, length)
      .reduce((total, digit, i) => total + digit * (length + 1 - i), 0);
    const rest = (sum * 10) % 11;

    digits.push(rest === 10 ? 0 : rest);
  }

  return digits.join('');
}

function randomPlate(): string {
  const letter = (): string => String.fromCharCode(65 + randomInt(26));

  return `${letter()}${letter()}${letter()}${randomInt(10)}${letter()}${randomInt(10)}${randomInt(10)}`;
}

function suffix(): string {
  return `${Date.now().toString(36)}${randomInt(1000)}`.toUpperCase();
}

function sign(body: string, timestamp: number, secret = env.secret): HeaderMap {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

  return { 'X-Webhook-Timestamp': String(timestamp), 'X-Webhook-Signature': `sha256=${digest}` };
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function decision(orderId: string, value: 'APPROVED' | 'REJECTED'): string {
  return JSON.stringify({ orderId, decision: value });
}

function notify(body: string, headers: HeaderMap = sign(body, nowSeconds())): Promise<ApiResponse> {
  return call('POST', WEBHOOK_PATH, { rawBody: body, headers });
}

function record(name: string, passed: boolean, detail: string): void {
  checks.push({ name, passed, detail });
  print(`${passed ? 'PASS' : 'FAIL'}  ${name}${passed ? '' : `  -> ${detail}`}`);
}

function expectResponse(name: string, response: ApiResponse, status: number, code?: string): void {
  const receivedCode = text(response.body, 'error', 'code');
  const passed = response.status === status && (code === undefined || receivedCode === code);

  record(name, passed, `status ${response.status} ${receivedCode}`.trim());
}

type Fixture = { token: string; customerDocument: string; serviceId: string; partId: string };

async function signIn(): Promise<string> {
  const body = await expectStatus(
    call('POST', '/auth/sign-in', { body: { email: env.adminEmail, password: env.adminPassword } }),
    200,
    'login do ADMIN',
  );

  return text(body, 'accessToken');
}

async function createFixture(): Promise<Fixture> {
  const token = await signIn();
  const customerDocument = randomCpf();
  const id = suffix();

  await expectStatus(
    call('POST', '/customers', {
      token,
      body: { name: `Cliente Demo ${id}`, document: customerDocument },
    }),
    201,
    'cadastro do cliente',
  );

  const service = await expectStatus(
    call('POST', '/services', {
      token,
      body: { name: `Troca de oleo ${id}`, price: 120, estimatedMinutes: 45 },
    }),
    201,
    'cadastro do servico',
  );

  const part = await expectStatus(
    call('POST', '/parts', {
      token,
      body: {
        code: `DEMO-${id}`,
        name: 'Filtro de oleo',
        type: 'PART',
        unit: 'UN',
        unitPrice: 25.9,
        initialQuantity: 3,
        minimumStock: 1,
      },
    }),
    201,
    'cadastro da peca',
  );

  return { token, customerDocument, serviceId: text(service, 'id'), partId: text(part, 'id') };
}

/** OS com 1 servico e 2 unidades da peca (de 3 em estoque), orcamento enviado ao cliente. */
async function orderAwaitingApproval({
  token,
  customerDocument,
  serviceId,
  partId,
}: Fixture): Promise<string> {
  const vehicle = { plate: randomPlate(), brand: 'Fiat', model: 'Argo', year: 2022 };
  const order = await expectStatus(
    call('POST', '/service-orders', { token, body: { customerDocument, vehicle } }),
    201,
    'abertura da OS',
  );
  const orderId = text(order, 'id');

  await expectStatus(
    call('POST', `/service-orders/${orderId}/services`, { token, body: { serviceId } }),
    201,
    'inclusao do servico',
  );
  await expectStatus(
    call('POST', `/service-orders/${orderId}/parts`, { token, body: { partId, quantity: 2 } }),
    201,
    'inclusao da peca',
  );
  await expectStatus(
    call('POST', `/service-orders/${orderId}/diagnosis`, { token }),
    200,
    'diagnostico',
  );
  await expectStatus(
    call('POST', `/service-orders/${orderId}/budget/send`, { token }),
    200,
    'envio do orcamento',
  );

  return orderId;
}

async function orderStatus(fixture: Fixture, orderId: string): Promise<string> {
  const order = await expectStatus(
    call('GET', `/service-orders/${orderId}`, { token: fixture.token }),
    200,
    'consulta da OS',
  );

  return text(order, 'status');
}

async function reserved(fixture: Fixture): Promise<string> {
  const part = await expectStatus(
    call('GET', `/parts/${fixture.partId}`, { token: fixture.token }),
    200,
    'consulta da peca',
  );

  return text(part, 'reserved');
}

async function approvalCases(fixture: Fixture, orderId: string): Promise<void> {
  print('\nAprovacao e reenvio');

  const approved = await notify(decision(orderId, 'APPROVED'));
  expectResponse('aprovacao assinada responde 200', approved, 200);
  record(
    'OS foi para IN_EXECUTION',
    text(approved.body, 'status') === 'IN_EXECUTION',
    text(approved.body, 'status'),
  );
  const reservedAfterApproval = await reserved(fixture);
  record('2 pecas reservadas no estoque', reservedAfterApproval === '2', reservedAfterApproval);

  const resent = await notify(decision(orderId, 'APPROVED'));
  expectResponse('reenvio da mesma aprovacao responde 200', resent, 200);
  const reservedAfterResend = await reserved(fixture);
  record('reenvio nao reserva de novo', reservedAfterResend === '2', reservedAfterResend);

  expectResponse(
    'recusa depois de aprovado responde 422',
    await notify(decision(orderId, 'REJECTED')),
    422,
    'INVALID_ORDER_TRANSITION',
  );
}

async function signatureCases(fixture: Fixture, orderId: string): Promise<void> {
  print('\nAssinatura');

  const body = decision(orderId, 'APPROVED');
  const expired = nowSeconds() - env.toleranceSeconds - 60;

  expectResponse(
    'sem headers de assinatura responde 401',
    await notify(body, {}),
    401,
    'MISSING_SIGNATURE',
  );
  expectResponse(
    'assinada com outro segredo responde 401',
    await notify(body, sign(body, nowSeconds(), FOREIGN_SECRET)),
    401,
    'INVALID_SIGNATURE',
  );
  expectResponse(
    'timestamp fora da janela responde 401',
    await notify(body, sign(body, expired)),
    401,
    'EXPIRED_SIGNATURE',
  );
  expectResponse(
    'corpo alterado depois de assinado responde 401',
    await notify(decision(orderId, 'REJECTED'), sign(body, nowSeconds())),
    401,
    'INVALID_SIGNATURE',
  );

  const status = await orderStatus(fixture, orderId);
  record('OS continua AWAITING_APPROVAL depois dos 401', status === 'AWAITING_APPROVAL', status);
}

async function stockAndRejectionCases(fixture: Fixture, orderId: string): Promise<void> {
  print('\nEstoque e recusa');

  expectResponse(
    'aprovacao sem saldo responde 422',
    await notify(decision(orderId, 'APPROVED')),
    422,
    'INSUFFICIENT_STOCK',
  );

  const statusAfterFailure = await orderStatus(fixture, orderId);
  record(
    'OS continua AWAITING_APPROVAL sem saldo',
    statusAfterFailure === 'AWAITING_APPROVAL',
    statusAfterFailure,
  );

  const reservedAfterFailure = await reserved(fixture);
  record('reserva da primeira OS nao mudou', reservedAfterFailure === '2', reservedAfterFailure);

  const rejected = await notify(decision(orderId, 'REJECTED'));
  expectResponse('recusa assinada responde 200', rejected, 200);
  record(
    'OS voltou para IN_DIAGNOSIS',
    text(rejected.body, 'status') === 'IN_DIAGNOSIS',
    text(rejected.body, 'status'),
  );
}

async function invalidRequestCases(): Promise<void> {
  print('\nRequisicoes invalidas');

  expectResponse(
    'OS inexistente responde 404',
    await notify(decision(UNKNOWN_ORDER_ID, 'APPROVED')),
    404,
    'NOT_FOUND',
  );
  expectResponse(
    'decisao desconhecida responde 400',
    await notify(JSON.stringify({ orderId: UNKNOWN_ORDER_ID, decision: 'MAYBE' })),
    400,
  );
}

async function main(): Promise<void> {
  print(`API: ${env.baseUrl}`);

  const fixture = await createFixture();
  const first = await orderAwaitingApproval(fixture);
  const second = await orderAwaitingApproval(fixture);

  print(`OS de teste: ${first} e ${second}`);

  await approvalCases(fixture, first);
  await signatureCases(fixture, second);
  await stockAndRejectionCases(fixture, second);
  await invalidRequestCases();

  const failed = checks.filter((check) => !check.passed).length;

  print(`\n${checks.length - failed}/${checks.length} casos passaram`);
  process.exitCode = failed === 0 ? 0 : 1;
}

await main();
