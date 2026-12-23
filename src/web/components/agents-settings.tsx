import { usePageData } from '../hooks/use-page-data';
import { agentLimits } from '../../shared/agent-limits';
import { Loading, Notice } from './ui';

type DesktopStatus = {
  turns?: Array<{ source: string; visible: boolean; task: boolean }>;
};

const count = (value: number) => value.toLocaleString('en');

/**
 * What Mute does on its own, stated as numbers rather than promises.
 *
 * Every number here is read from `src/shared/agent-limits.ts`, which the dispatcher enforces, so
 * this page cannot claim a limit the server does not apply.
 */
export function AgentsSettings() {
  const { data, error } = usePageData<DesktopStatus>('/api/desktop/status');
  const running = data?.turns?.filter((turn) => turn.task).length;

  return (
    <>
      <section className="account-region">
        <div className="account-preference-row">
          <span>Parts at once</span>
          <span className="field-hint">{agentLimits.parallelParts}</span>
        </div>
        <p className="field-hint">
          Mute splits a large request into parts and runs up to {agentLimits.parallelParts} at the
          same time. On this computer that is the cap: it runs on one core, so a fourth part would
          not finish sooner, it would only make the other three slower.
        </p>
        <div className="account-preference-row">
          <span>Spend cap for one run</span>
          <span className="field-hint">{count(agentLimits.runTokens)} tokens</span>
        </div>
        <p className="field-hint">
          A run stops starting new parts when it reaches the cap. The part already running is
          allowed to finish, so the work it paid for is not lost.
        </p>
        <div className="account-preference-row">
          <span>One part</span>
          <span className="field-hint">
            {agentLimits.partSteps} steps, {agentLimits.partSeconds} seconds
          </span>
        </div>
        <p className="field-hint">
          A part that reaches either limit reports what it found instead of retrying.
        </p>
        <div className="account-preference-row">
          <span>Browser windows</span>
          <span className="field-hint">{agentLimits.browserSessions}</span>
        </div>
        <p className="field-hint">
          One of them is always yours: work Mute starts on its own can never take it.
        </p>
      </section>
      <section className="account-region">
        <h3>Running now</h3>
        {error ? (
          <Notice>{error}</Notice>
        ) : running === undefined ? (
          <Loading />
        ) : running === 0 ? (
          <p className="field-hint">Nothing is running in the background.</p>
        ) : (
          <p className="field-hint">
            {running === 1 ? '1 task is running' : `${running} tasks are running`} in the
            background. Each one runs its turns one at a time.
          </p>
        )}
      </section>
      <section className="account-region">
        <h3>What an agent may use</h3>
        <div className="account-preference-row">
          <span>Actions it can run</span>
          <span className="field-hint">Rules</span>
        </div>
        <div className="account-preference-row">
          <span>Apps on this computer</span>
          <span className="field-hint">Computer use</span>
        </div>
        <div className="account-preference-row">
          <span>Files it can read</span>
          <span className="field-hint">Privacy &amp; data</span>
        </div>
        <div className="account-preference-row">
          <span>Paying, sending, booking</span>
          <span className="field-hint">Always asks you</span>
        </div>
        <p className="field-hint">
          An agent cannot widen any of these itself. Every change is made on these pages, by you.
        </p>
      </section>
    </>
  );
}
