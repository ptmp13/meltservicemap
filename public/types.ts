import type { NavigationPublicPluginStart } from '@kbn/navigation-plugin/public';

export interface MeltservicemapPluginSetup {
  getGreeting: () => string;
}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface MeltservicemapPluginStart {}

export interface AppPluginStartDependencies {
  navigation: NavigationPublicPluginStart;
}
