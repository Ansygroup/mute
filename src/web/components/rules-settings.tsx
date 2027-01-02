import { useId, useState } from 'react';
import {
  namesCommand,
  qualifierProblem,
  type PermissionRule,
  type PermissionRuleEffect,
} from '../../shared/permission-rules';
import { api } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';
import { Button, Field, Input, Loading, Notice } from './ui';
import { Select } from './fields';

interface RulesResponse {
  rules: PermissionRule[];
}

const actionSuggestions = [
  'any',
  'NOD_browser',
  'NOD_schedule_create',
  'NOD_schedule_update',
  'NOD_schedule_pause',
  'NOD_model_select',
  'LOCAL_FILES_READ',
];

function describe(rule: PermissionRule) {
  const scope = rule.action === 'any' ? 'Any action' : rule.action;
  return rule.qualifier ? `${scope} for the command "${rule.qualifier}"` : scope;
}

export function RulesSettings() {
  const { data, loading, error: loadError, refresh } = usePageData<RulesResponse>('/api/rules');
  const [effect, setEffect] = useState<PermissionRuleEffect>('allow');
  const [action, setAction] = useState('');
  const [qualifier, setQualifier] = useState('');
  const [note, setNote] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();

  async function addRule() {
    // A blank command on an Allow rule is the one shape this page must not save: it reads like a
    // narrow permission and covers every command of the action.
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/rules', {
        method: 'POST',
        body: JSON.stringify({
          effect,
          action,
          qualifier,
          note,
          expiresAt: expiresAt || null,
        }),
      });
      setAction('');
      setQualifier('');
      setNote('');
      setExpiresAt('');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The rule could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(rule: PermissionRule) {
    setBusy(true);
    setError('');
    try {
      await api(`/api/rules/${rule.id}/revoke`, { method: 'POST' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The rule could not be revoked.');
    } finally {
      setBusy(false);
    }
  }

  const rules = data?.rules ?? [];
  const needsCommand = namesCommand(action);
  const problem = qualifierProblem({ effect, action, qualifier });
  return (
    <div className="rules-settings">
      <p className="field-hint">
        Standing permissions for actions Mute runs. An allow rule runs matching actions without
        asking; an ask-first rule always asks, even when something else would cover them. Rules
        never cover payments, spending limits, notification settings or changes to the rules
        themselves.
      </p>
      {loadError && <Notice>{loadError}</Notice>}
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <Loading label="Loading rules…" />
      ) : rules.length === 0 ? (
        <p className="field-hint">No standing rules yet.</p>
      ) : (
        <ul className="rules-list">
          {rules.map((rule) => (
            <li key={rule.id} className="account-preference-row rules-row">
              <span className={`rules-effect rules-effect-${rule.effect}`}>
                {rule.effect === 'allow' ? 'Allow' : 'Ask first'}
              </span>
              <span className="rules-body">
                <span>{describe(rule)}</span>
                {rule.note && <span className="field-hint">{rule.note}</span>}
                <span className="field-hint">
                  {rule.expiresAt
                    ? `Expires ${new Date(rule.expiresAt).toLocaleString()}`
                    : 'No expiry'}
                  {' · '}
                  {rule.useCount === 0
                    ? 'Never used'
                    : `Used ${rule.useCount}×, last ${rule.lastUsedAt ? new Date(rule.lastUsedAt).toLocaleString() : ''}`}
                </span>
              </span>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void revoke(rule)}>
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="rules-form"
        onSubmit={(event) => {
          event.preventDefault();
          void addRule();
        }}
      >
        <Field label="Effect">
          <Select
            id={`${id}-effect`}
            value={effect}
            values={['allow', 'ask'] as const}
            labels={{ allow: 'Allow without asking', ask: 'Always ask first' }}
            ariaLabel="Effect"
            disabled={busy}
            onChange={(next) => setEffect(next as PermissionRuleEffect)}
          />
        </Field>
        <Field label="Action">
          <Input
            id={`${id}-action`}
            value={action}
            disabled={busy}
            required
            maxLength={200}
            list={`${id}-actions`}
            placeholder="any, or an exact action name"
            onChange={(event) => setAction(event.target.value)}
          />
          <datalist id={`${id}-actions`}>
            {actionSuggestions.map((suggestion) => (
              <option key={suggestion} value={suggestion} />
            ))}
          </datalist>
        </Field>
        <Field
          label={`Only for this exact command (${needsCommand ? 'required' : 'optional'})`}
          hint={
            needsCommand
              ? 'An Allow rule here has to name the one command it covers. Without it the rule would allow every command the action runs, including a delete, which turns the ask off.'
              : undefined
          }
        >
          <Input
            id={`${id}-qualifier`}
            value={qualifier}
            disabled={busy}
            required={needsCommand}
            aria-invalid={needsCommand && !qualifier.trim() ? true : undefined}
            maxLength={500}
            placeholder="e.g. git status"
            onChange={(event) => setQualifier(event.target.value)}
          />
        </Field>
        <Field label="Note (optional)">
          <Input
            id={`${id}-note`}
            value={note}
            disabled={busy}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        <Field label="Expires at (optional)">
          <Input
            id={`${id}-expires`}
            type="datetime-local"
            value={expiresAt}
            disabled={busy}
            onChange={(event) => setExpiresAt(event.target.value)}
          />
        </Field>
        <Button type="submit" disabled={busy || !action.trim() || Boolean(problem)}>
          Add rule
        </Button>
      </form>
    </div>
  );
}
