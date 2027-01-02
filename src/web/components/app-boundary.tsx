import { Component, createRef, type ErrorInfo, type ReactNode } from 'react';
import { useSession } from '../hooks/use-session';
import { desktopRendererReady, desktopReportError } from '../lib/desktop';
import { captureAnalytics } from '../lib/analytics';
import { recordFeedbackError } from '../lib/feedback-errors';
import { buttonVariants } from './shadcn/button';
import { FeedbackDialog } from './feedback-lazy';

/**
 * The component React says was rendering when the throw happened.
 *
 * `componentStack` is a list of frames, the innermost first, and the first one is the component that
 * threw or the nearest one above it. A boundary that reports "a render failed" with no name leaves
 * the next person to guess, which is how a `.trim()` on missing page data looked like a blank page
 * for a day: the message was there, the component was not.
 */
export function thrownComponent(componentStack: string | null | undefined): string | null {
  if (!componentStack) return null;
  for (const raw of componentStack.split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('at ')) continue;
    const name = line.slice(3).trim().split(/[\s(]/)[0];
    if (name) return name;
  }
  return null;
}

export class AppBoundary extends Component<
  { children: ReactNode; ownerId: string | null },
  {
    failed: boolean;
    feedbackOpen: boolean;
    error: { message: string; component: string | null } | null;
  }
> {
  state: {
    failed: boolean;
    feedbackOpen: boolean;
    error: { message: string; component: string | null } | null;
  } = { failed: false, feedbackOpen: false, error: null };
  feedbackTrigger = createRef<HTMLButtonElement>();
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    const message = error instanceof Error ? error.message : String(error);
    const component = thrownComponent(info?.componentStack);
    recordFeedbackError('render', error);
    /*
     * The page's own account of what threw, sent to the startup log. Everything the page records
     * otherwise is dropped until an owner id exists (`recordFeedbackError` returns early without
     * one), which is exactly the state a first run with no backend is in - so a throw on Settings
     * with no session left no trace anywhere a packaged run could be read.
     */
    desktopReportError({
      message,
      component,
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
    });
    this.setState({ error: { message, component } });
    desktopRendererReady();
    captureAnalytics('ui_error', { area: 'application', action: 'render' });
  }
  render() {
    if (this.state.failed)
      return (
        <main className="empty-state">
          <h1>Let’s try that again.</h1>
          <p>The workspace could not be displayed.</p>
          {this.state.error && (
            <p>
              {this.state.error.component
                ? `${this.state.error.component} could not be drawn: `
                : ''}
              {this.state.error.message}
            </p>
          )}
          <button className={buttonVariants()} onClick={() => window.location.reload()}>
            Reload Mute
          </button>
          {this.props.ownerId && (
            <>
              <button
                ref={this.feedbackTrigger}
                className={buttonVariants({ variant: 'outline' })}
                onClick={() => this.setState({ feedbackOpen: true })}
              >
                Report bug
              </button>
              <FeedbackDialog
                ownerId={this.props.ownerId}
                open={this.state.feedbackOpen}
                onOpenChange={(feedbackOpen) => this.setState({ feedbackOpen })}
                returnFocus={() => this.feedbackTrigger.current}
              />
            </>
          )}
        </main>
      );
    return this.props.children;
  }
}

export function AppRoot({
  children,
}: {
  children(sessionState: ReturnType<typeof useSession>): ReactNode;
}) {
  const sessionState = useSession();
  const ownerId =
    !sessionState.loading && !sessionState.locked && sessionState.session?.settings
      ? (sessionState.session.user?.id ?? null)
      : null;
  return (
    <AppBoundary key={`${ownerId ?? ''}:${sessionState.epoch}`} ownerId={ownerId}>
      {children(sessionState)}
    </AppBoundary>
  );
}
