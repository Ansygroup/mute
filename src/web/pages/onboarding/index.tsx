import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { AccountUser } from '../../../shared/account';
import type { ModelsResponse } from '../../../shared/models';
import {
  onboardingSteps,
  onboardingVersion,
  type OnboardingStep,
} from '../../../shared/onboarding';
import { Button } from '../../components/ui';
import { SetupProgress } from '../../components/setup-progress';
import {
  desktopRuntimeAvailable,
  desktopRendererReady,
  desktopSettingsAvailable,
  getDesktopSettings,
} from '../../lib/desktop';
import { DesktopPreferencesSetup } from './steps/desktop-preferences';
import { useBrowserTimeZone } from '../../hooks/use-browser-time-zone';
import { modelReady } from '../../hooks/use-models';
import { usePageData } from '../../hooks/use-page-data';
import { api, ApiError, errorMessage } from '../../lib/api';
import { subscribeAppEvents } from '../../lib/app-events';
import { pageDataCache } from '../../lib/page-data-cache';
import { analyticsForCurrentSession, captureAnalytics } from '../../lib/analytics';
import { browserNotificationStatus } from '../../lib/browser-notifications';
import { clearStored, readStep, writeStep } from './storage';
import { Welcome } from './steps/welcome';
import { Brain } from './steps/brain';
import { Task } from './steps/task';
import { Privacy } from './steps/privacy';
import { Notifications } from './steps/notifications';
import { OnboardingFrame } from './frame';

export type StepProps = {
  ownerId: string;
  arrived: 'forward' | 'back';
  quiet?: boolean;
  onNext(): void;
  onBack(): void;
  onSkip?(): void;
  nextLabel?: string;
  usageShared?: boolean;
  traces?: { enabled: boolean; onChange(enabled: boolean): Promise<void> };
};

const screens: Record<OnboardingStep, ComponentType<StepProps>> = {
  welcome: Welcome,
  brain: Brain,
  task: Task,
  notifications: Notifications,
  privacy: Privacy,
};

function notificationsOff(ownerId: string) {
  if (desktopSettingsAvailable()) return true;
  const status = browserNotificationStatus(ownerId);
  return status.available && status.permission !== 'denied' && !status.enabled;
}

// The first message is written before the chat opens, so its idea cards are ready when it does.
function primeSuggestions() {
  void api('/api/onboarding/suggestions', { method: 'POST', body: '{}' }).catch(() => {});
}

type SetupStep = OnboardingStep | 'preferences';

export function Onboarding({
  user,
  onComplete,
  usageShared = false,
  traces,
  onTraces,
}: {
  user: AccountUser;
  onComplete(): Promise<void>;
  usageShared?: boolean;
  traces?: boolean;
  onTraces?(enabled: boolean): Promise<void>;
}) {
  useBrowserTimeZone();
  const desktop = desktopRuntimeAvailable();
  const privacy = usageShared || (traces !== undefined && Boolean(onTraces));
  const models = usePageData<ModelsResponse>('/api/models');
  const [position, setPosition] = useState<{
    step: SetupStep;
    arrived: StepProps['arrived'];
    quiet?: boolean;
  }>(() => {
    const url = new URL(window.location.href);
    const replay = url.searchParams.get('replay') === '1';
    const nativePreferences =
      desktop && url.searchParams.get('preferences') === 'required' && !replay;
    const welcomed = desktop && url.searchParams.get('welcome') === 'complete' && !replay;
    if (replay) {
      clearStored();
      url.searchParams.delete('replay');
    }
    if (welcomed) url.searchParams.delete('welcome');
    if (nativePreferences) url.searchParams.delete('preferences');
    if (replay || welcomed || nativePreferences)
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    const stored = readStep<{ owner: string; step: string; version?: number }>();
    const savedStep = stored?.step;
    const step: SetupStep = nativePreferences
      ? 'preferences'
      : stored?.owner === user.id &&
          stored.version === onboardingVersion &&
          (onboardingSteps.includes(savedStep as OnboardingStep) ||
            (desktop && savedStep === 'preferences')) &&
          savedStep !== 'welcome'
        ? (savedStep as SetupStep)
        : welcomed
          ? 'brain'
          : 'welcome';
    if (step === 'welcome') clearStored();
    return {
      step,
      arrived: 'forward',
      quiet: welcomed && step === 'brain',
    };
  });
  const { arrived } = position;
  const [askNotifications, setAskNotifications] = useState(() => notificationsOff(user.id));
  const [finishing, setFinishing] = useState(0);
  const [completionFailed, setCompletionFailed] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState<'brain' | null>(null);
  const [skipModelStep, setSkipModelStep] = useState<boolean | null>(null);
  const steps = onboardingSteps.filter(
    (item) =>
      (item !== 'brain' || skipModelStep !== true) &&
      (item !== 'notifications' || askNotifications) &&
      (item !== 'privacy' || privacy),
  );
  // A saved step can be one this copy no longer asks, or the last one it does: continue from the
  // next step it asks, and finish when there is none.
  const at = position.step === 'preferences' ? -1 : onboardingSteps.indexOf(position.step);
  const step: SetupStep | null =
    position.step === 'preferences'
      ? 'preferences'
      : (steps.find((item) => onboardingSteps.indexOf(item) >= at) ?? null);
  const index = step === 'preferences' ? steps.length : step ? steps.indexOf(step) : steps.length;
  const last = step !== null && step !== 'preferences' && index === steps.length - 1;
  const active = useRef(false);
  const initialModelsChecked = useRef(false);
  const main = useRef<HTMLElement>(null);
  const viewed = useRef<{
    owner: string;
    step: OnboardingStep;
    direction: StepProps['arrived'];
  } | null>(null);

  useEffect(() => {
    desktopRendererReady();
  }, []);

  useEffect(() => {
    if (!desktopSettingsAvailable() || position.step === 'preferences') return;
    let current = true;
    void getDesktopSettings()
      .then((settings) => {
        if (current && settings.notifications) setAskNotifications(false);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [user.id]);

  useEffect(
    () =>
      subscribeAppEvents(user.id, {
        open: () => pageDataCache.revalidateActive('/api/models'),
        error() {},
        message: (event) => {
          if (JSON.parse(event.data).type === 'refresh')
            pageDataCache.revalidateActive('/api/models');
        },
      }),
    [user.id],
  );

  useEffect(() => {
    if (!step || step === 'preferences') return;
    writeStep({ owner: user.id, step, version: onboardingVersion });
    if (
      viewed.current?.owner !== user.id ||
      viewed.current.step !== step ||
      viewed.current.direction !== arrived
    ) {
      viewed.current = { owner: user.id, step, direction: arrived };
      captureAnalytics('onboarding_step_viewed', {
        step,
        direction: arrived,
      });
    }
  }, [step, user.id]);

  useLayoutEffect(() => {
    if (main.current) {
      main.current.scrollTop = 0;
      main.current.focus({ preventScroll: true });
    }
  }, [step, user.id]);

  // The model step is skipped when a connection can answer already, including a model the server
  // was configured with. A model list already in the page cache answers the first render, and a
  // fresh read still follows it: only that fresh read may move the flow back to the model step,
  // because a cached failure can be a state the person has since fixed.
  useEffect(() => {
    let current = true;
    const apply = (data: ModelsResponse | null | undefined, fresh: boolean) => {
      if (!current) return;
      const ready = modelCanAnswer(data);
      initialModelsChecked.current = true;
      setSkipModelStep(ready);
      if (fresh && !ready && index > steps.indexOf('brain'))
        setPosition({ step: 'brain', arrived: 'forward' });
      if (ready)
        setPosition((position) =>
          position.step === 'brain' ? { step: 'task', arrived: 'forward' } : position,
        );
    };
    const cached = pageDataCache.getSnapshot<ModelsResponse>('/api/models');
    if (cached.data && !cached.error) apply(cached.data, false);
    void pageDataCache
      .refresh('/api/models')
      .then(() => {
        const latest = pageDataCache.getSnapshot<ModelsResponse>('/api/models');
        if (latest.error) apply(undefined, true);
        else apply(latest.data, true);
      })
      .catch(() => apply(undefined, true));
    return () => {
      current = false;
    };
  }, [user.id]);

  useEffect(() => {
    if (!initialModelsChecked.current || !models.data) return;
    setSkipModelStep((previous) => previous !== false && modelCanAnswer(models.data));
  }, [models.data]);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, [user.id]);

  useEffect(() => {
    if (step !== null || finishing) return;
    setFinishing(1);
  }, [step, finishing]);

  useEffect(() => {
    if (!finishing) return;
    const capture = analyticsForCurrentSession();
    onComplete()
      .then(() => {
        clearStored();
      })
      .catch((cause) => {
        capture('ui_error', { area: 'onboarding', action: 'save' });
        if (active.current) {
          setCompletionFailed(true);
          setError(errorMessage(cause));
          setMissing(cause instanceof ApiError && cause.step === 'brain' ? 'brain' : null);
        }
      });
  }, [finishing]);

  function retry() {
    setError('');
    setCompletionFailed(false);
    setFinishing((attempt) => attempt + 1);
  }

  function go(offset: 1 | -1) {
    const next = steps[index + offset];
    if (next) {
      setError('');
      setCompletionFailed(false);
      setPosition({ step: next, arrived: offset > 0 ? 'forward' : 'back' });
    }
  }

  function skipped() {
    if (step === 'task' || step === 'notifications')
      captureAnalytics('onboarding_step_skipped', { step });
  }

  function next() {
    if (step === 'task') primeSuggestions();
    if (step !== 'preferences' && !last) return void go(1);
    if (desktop && step !== 'preferences')
      return setPosition({ step: 'preferences', arrived: 'forward' });
    if (finishing) return;
    retry();
  }

  if (step === null || (finishing && !completionFailed))
    return <SetupProgress title="Getting ready…" />;

  if (finishing) {
    return (
      <SetupProgress
        title="Setup needs another try."
        description="Your progress is saved."
        error={error}
      >
        {missing ? (
          <Button
            variant="outline"
            onClick={() => {
              setFinishing(0);
              setCompletionFailed(false);
              setError('');
              setMissing(null);
              setPosition({ step: 'brain', arrived: 'back' });
            }}
          >
            Set up a model
          </Button>
        ) : (
          <Button variant="outline" onClick={retry}>
            Try again
          </Button>
        )}
      </SetupProgress>
    );
  }

  if (step === 'preferences') return <DesktopPreferencesSetup onReady={next} steps={steps} />;

  const Screen = screens[step];
  return (
    <OnboardingFrame step={step} steps={steps} mainRef={main}>
      <div className="ob-screen" inert={Boolean(finishing)} aria-busy={Boolean(finishing)}>
        <Screen
          key={step}
          ownerId={user.id}
          arrived={arrived}
          quiet={position.quiet}
          onNext={next}
          onBack={() => void go(-1)}
          onSkip={skipped}
          nextLabel={!desktop && last ? 'Start chatting' : undefined}
          usageShared={usageShared}
          traces={
            (step === 'privacy' || step === 'welcome') && traces !== undefined && onTraces
              ? { enabled: traces, onChange: onTraces }
              : undefined
          }
        />
      </div>
    </OnboardingFrame>
  );
}

function modelCanAnswer(data: ModelsResponse | null | undefined) {
  return modelReady(data) && !data?.selectionIssue;
}
