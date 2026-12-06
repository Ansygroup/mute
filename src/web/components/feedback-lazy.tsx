import { lazy, Suspense, type ComponentProps } from 'react';

const feedbackModule = import('./feedback');
const LazyFeedbackDialog = lazy(() => feedbackModule.then((m) => ({ default: m.FeedbackDialog })));

export function FeedbackDialog(props: ComponentProps<typeof LazyFeedbackDialog>) {
  return (
    <Suspense fallback={null}>
      <LazyFeedbackDialog {...props} />
    </Suspense>
  );
}
