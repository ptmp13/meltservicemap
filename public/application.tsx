import React from 'react';
import ReactDOM from 'react-dom';
import type { AppMountParameters, CoreStart } from '@kbn/core/public';
import { KibanaRenderContextProvider } from '@kbn/react-kibana-context-render';
import type { AppPluginStartDependencies } from './types';
import { MeltservicemapApp } from './components/app';

export const renderApp = (
  coreStart: CoreStart,
  { navigation }: AppPluginStartDependencies,
  { appBasePath, element }: AppMountParameters
) => {
  const { notifications, http } = coreStart;
  ReactDOM.render(
    <KibanaRenderContextProvider {...coreStart}>
      <MeltservicemapApp
        basename={appBasePath}
        notifications={notifications}
        http={http}
        navigation={navigation}
      />
    </KibanaRenderContextProvider>,
    element
  );

  return () => ReactDOM.unmountComponentAtNode(element);
};
