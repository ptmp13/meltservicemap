import { MeltservicemapPlugin } from './plugin';

// This exports static code and TypeScript types,
// as well as, Kibana Platform `plugin()` initializer.
export function plugin() {
  return new MeltservicemapPlugin();
}
export type { MeltservicemapPluginSetup, MeltservicemapPluginStart } from './types';
