import type { Container } from 'inversify';
import { TYPES } from '../../application/dto/Types.ts';
import { AuthController } from '../http/controllers/AuthController.ts';
import { BudgetWebhookController } from '../http/controllers/BudgetWebhookController.ts';
import { CustomerController } from '../http/controllers/CustomerController.ts';
import { HealthController } from '../http/controllers/HealthController.ts';
import { ReportController } from '../http/controllers/ReportController.ts';
import { ServiceOrderController } from '../http/controllers/ServiceOrderController.ts';
import { ServiceOrderWorkflowController } from '../http/controllers/ServiceOrderWorkflowController.ts';
import { TrackingController } from '../http/controllers/TrackingController.ts';
import { ServiceController } from '../http/controllers/ServiceController.ts';
import { PartController } from '../http/controllers/PartController.ts';
import { VehicleController } from '../http/controllers/VehicleController.ts';

/**
 * Todo controller e ligado ao mesmo simbolo `TYPES.Controller`; o app resolve a
 * lista com `getAll` e registra as rotas declaradas via `@Route`/`@Auth`.
 */
export function configureControllers(container: Container): void {
  container.bind<object>(TYPES.Controller).to(HealthController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(AuthController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(CustomerController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(VehicleController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(PartController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(ServiceController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(ServiceOrderController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(ServiceOrderWorkflowController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(TrackingController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(BudgetWebhookController).inSingletonScope();
  container.bind<object>(TYPES.Controller).to(ReportController).inSingletonScope();
}
