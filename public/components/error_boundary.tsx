import React from 'react';
import { EuiCallOut } from '@elastic/eui';

interface ErrorBoundaryProps {
  title: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

// Keeps a render error in a sub-tree from unmounting the whole Service Map.
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error(`[meltservicemap] ${this.props.title}`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <EuiCallOut title={this.props.title} color="danger" iconType="alert" size="s">
          <p>{error.message}</p>
        </EuiCallOut>
      );
    }
    return this.props.children;
  }
}
