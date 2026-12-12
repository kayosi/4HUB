import { Component, Suspense, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Spinner } from '../ui';
import { ErrorState } from '../ui/states';

/**
 * Pages other than the landing, sign-in and signal pages are loaded on demand (see App.tsx), so a page can fail to load for a reason a
 * component never sees: the connection dropped, or a new version of the site was deployed and the old file no longer exists. Without a
 * boundary that would blank the whole application. The boundary resets when the person navigates somewhere else.
 */
class RouteBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean; key: string }> {
  override state = { failed: false, key: this.props.resetKey };
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(props: { resetKey: string }, state: { key: string }) {
    return props.resetKey === state.key ? null : { failed: false, key: props.resetKey };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState
        message="This page could not be loaded. Check your connection; if the problem continues, reload to get the latest version of the site."
        onRetry={() => window.location.reload()}
      />
    );
  }
}

/** The routed page area. The header, navigation and footer stay on screen while a page's code is fetched. */
export function RoutedContent() {
  const { pathname } = useLocation();
  return (
    <RouteBoundary resetKey={pathname}>
      <Suspense fallback={<Spinner label="Loading page" />}>
        <Outlet />
      </Suspense>
    </RouteBoundary>
  );
}
