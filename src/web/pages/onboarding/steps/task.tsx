import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { profileJobs, profileTextChars, type ProfileJob } from '../../../../shared/onboarding';
import { onboardingProfileAnswers } from '../../../../shared/onboarding-analytics';
import { Check, Pencil, X } from '../../../components/icons';
import { Rise } from '../../../components/motion';
import { Notice } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { analyticsForCurrentSession } from '../../../lib/analytics';
import type { StepProps } from '..';
import { Bubble, Footer, Messages, useReveal, type RevealStep } from '../motion';

const sequence: RevealStep[] = [{ typing: 450 }, { wait: 200 }];

/**
 * The one question first run asks about the person. Mute turns the answer into the ideas it
 * offers in the first message, so it is written as work to hand over rather than as a survey.
 */
export function Task({ arrived, onNext, onBack, onSkip }: StepProps) {
  const { revealed, typing, done, skip } = useReveal(sequence, { enabled: arrived === 'forward' });
  const [jobs, setJobs] = useState<ProfileJob[]>([]);
  const [other, setOther] = useState('');
  const [writing, setWriting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const answer = other.trim();

  useEffect(() => {
    if (writing) input.current?.focus();
  }, [writing]);

  function toggle(job: ProfileJob) {
    setError('');
    setJobs((value) =>
      value.includes(job) ? value.filter((item) => item !== job) : [...value, job],
    );
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    const capture = analyticsForCurrentSession();
    const profile = { jobs, ...(answer ? { jobsText: answer } : {}) };
    try {
      await api('/api/onboarding/profile', { method: 'POST', body: JSON.stringify(profile) });
      capture('onboarding_profile_answered', onboardingProfileAnswers({ roles: [], ...profile }));
      onNext();
    } catch (cause) {
      capture('ui_error', { area: 'onboarding', action: 'save' });
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const ready = jobs.length > 0 || answer.length > 0;

  return (
    <section className="ob-step ob-task" onClick={done ? undefined : skip}>
      <Messages
        revealed={revealed}
        typing={typing}
        items={[
          <Bubble>
            <strong>What should I take off your plate first?</strong> Pick as many as you like. I
            start with these in the chat.
          </Bubble>,
        ]}
      />
      <Rise show={done} className="ob-chips">
        {profileJobs.map((job) => (
          <button
            key={job.id}
            type="button"
            className="ob-chip"
            aria-pressed={jobs.includes(job.id)}
            disabled={saving}
            onClick={() => toggle(job.id)}
          >
            <span className="ob-chip-mark" aria-hidden="true">
              {jobs.includes(job.id) && <Check size={12} strokeWidth={3} />}
            </span>
            {job.label}
          </button>
        ))}
        {writing || answer ? (
          <span className="ob-chip-input">
            <Pencil size={16} aria-hidden="true" />
            <input
              ref={input}
              type="text"
              aria-label="Something else"
              placeholder="Something else"
              value={other}
              maxLength={profileTextChars}
              disabled={saving}
              data-analytics-private
              onChange={(event) => {
                setOther(event.target.value);
                setError('');
              }}
              onKeyDown={(event: KeyboardEvent) => {
                if (event.key !== 'Enter') return;
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (ready) void save();
              }}
            />
            <button
              type="button"
              className="ob-chip-action"
              aria-label="Clear something else"
              disabled={saving}
              onClick={() => {
                setOther('');
                setWriting(false);
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="ob-chip"
            disabled={saving}
            onClick={() => setWriting(true)}
          >
            <Pencil size={16} aria-hidden="true" />
            Something else
          </button>
        )}
      </Rise>
      {error && (
        <Notice>
          <span data-analytics-private>{error}</span>
        </Notice>
      )}
      <Footer
        onBack={onBack}
        busy={saving}
        onSkip={() => {
          onSkip?.();
          onNext();
        }}
        skipLabel="Skip for now"
        onNext={() => void save()}
        nextLabel={saving ? 'Saving…' : 'Continue'}
        nextDisabled={!ready}
        summary={ready || saving ? undefined : 'Pick one, or write your own.'}
      />
    </section>
  );
}
