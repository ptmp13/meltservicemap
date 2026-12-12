import type {
  PluginInitializerContext,
  CoreSetup,
  CoreStart,
  Plugin,
  Logger,
} from '@kbn/core/server';
import type { MeltservicemapPluginSetup, MeltservicemapPluginStart } from './types';
import { registerServiceMapRoutes } from './routes/service_map';
import { registerServiceOverviewRoute } from './routes/service_overview';

export class MeltservicemapPlugin
  implements Plugin<MeltservicemapPluginSetup, MeltservicemapPluginStart>
{
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(core: CoreSetup) {
    this.logger.debug('meltservicemap: Setup');
    const router = core.http.createRouter();

    registerServiceMapRoutes(router, this.logger);
    registerServiceOverviewRoute(router, this.logger);

    return {};
  }

  public start(core: CoreStart) {
    this.logger.debug('meltservicemap: Started');
    return {};
  }

  public stop() {}
}
