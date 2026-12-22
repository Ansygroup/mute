import type { ReactNode, Ref } from 'react';
import { onboardingSteps, type OnboardingStep } from '../../../shared/onboarding';
import { MuteGlyph } from '../../components/motion';

const stepNames: Record<OnboardingStep, string> = {
  welcome: 'Welcome to Mute',
  brain: 'How Mute answers',
  task: 'Your first task',
  notifications: 'Notifications',
  privacy: 'Help improve Mute',
};

export function OnboardingFrame({
  step,
  steps = onboardingSteps,
  mainRef,
  footer,
  children,
}: {
  step: OnboardingStep;
  steps?: readonly OnboardingStep[];
  mainRef?: Ref<HTMLElement>;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const welcome = step === 'welcome';
  const progressSteps = steps.filter((item) => item !== 'welcome');
  const index = progressSteps.findIndex((item) => item === step);
  return (
    <div className="ob" data-step={step}>
      {!welcome && (
        <header className="ob-header">
          <div className="ob-brand">
            <MuteGlyph mode="still" />
            <span>Mute</span>
          </div>
          <div
            className="ob-dots"
            role="img"
            aria-label={`Step ${index + 1} of ${progressSteps.length}`}
          >
            {progressSteps.map((dot, at) => (
              <span
                key={dot}
                data-state={at < index ? 'done' : at === index ? 'current' : 'next'}
              />
            ))}
          </div>
        </header>
      )}
      <main className="ob-main" ref={mainRef} tabIndex={-1} aria-label={stepNames[step]}>
        {children}
      </main>
      {footer && <footer className="ob-frame-footer">{footer}</footer>}
    </div>
  );
}
