import type { PluginInitializerContext } from '@kbn/core/server';

//  This exports static code and TypeScript types,
//  as well as, Kibana Platform `plugin()` initializer.

export async function plugin(initializerContext: PluginInitializerContext) {
  const { MeltservicemapPlugin } = await import('./plugin');
  return new MeltservicemapPlugin(initializerContext);
}

export type { MeltservicemapPluginSetup, MeltservicemapPluginStart } from './types';
