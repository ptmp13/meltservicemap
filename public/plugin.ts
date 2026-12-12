import { i18n } from '@kbn/i18n';
import {
  DEFAULT_APP_CATEGORIES,
  type AppMountParameters,
  type CoreSetup,
  type CoreStart,
  type Plugin,
} from '@kbn/core/public';
import type {
  MeltservicemapPluginSetup,
  MeltservicemapPluginStart,
  AppPluginStartDependencies,
} from './types';
import { PLUGIN_NAME } from '../common';

export class MeltservicemapPlugin
  implements Plugin<MeltservicemapPluginSetup, MeltservicemapPluginStart>
{
  public setup(core: CoreSetup): MeltservicemapPluginSetup {
    // Register an application into the side navigation menu under Observability
    core.application.register({
      id: 'meltservicemap',
      title: PLUGIN_NAME,
      euiIconType: 'apmApp',
      category: DEFAULT_APP_CATEGORIES.observability,
      order: 8100,
      async mount(params: AppMountParameters) {
        // Load application bundle
        const { renderApp } = await import('./application');
        // Get start services as specified in kibana.json
        const [coreStart, depsStart] = await core.getStartServices();
        // Render the application
        return renderApp(coreStart, depsStart as AppPluginStartDependencies, params);
      },
    });

    // Return methods that should be available to other plugins
    return {
      getGreeting() {
        return i18n.translate('meltservicemap.greetingText', {
          defaultMessage: 'Hello from {name}!',
          values: {
            name: PLUGIN_NAME,
          },
        });
      },
    };
  }

  public start(core: CoreStart): MeltservicemapPluginStart {
    return {};
  }

  public stop() {}
}
