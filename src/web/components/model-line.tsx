import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { keyConnection, keySettingsReady, noKeySettings, useModels } from '../hooks/use-models';
import { modelKeyError } from '../../shared/model-keys';
import {
  cannotRunLine,
  failedLine,
  preparingLine,
  startingLine,
} from '../../shared/model-status-lines.mjs';
import { modelProviders } from '../../shared/models';
import { Button, Input } from './ui';
import { Select } from './fields';

/**
 * The room's own line about the model, at the top of the conversation.
 *
 * It is the product speaking, not an error banner: a download in progress is normal and looks
 * normal. Each state carries the action in the same breath as the fact, and the one state whose
 * action is waiting - a download - has no control at all, because a button there would do nothing.
 *
 * Nothing here is stored. The line is computed from the live phase on every render, so once Zero
 * can answer it is gone, and it never comes back as furniture on a later launch.
 */
/* Read from the provider table, not written here: the ones a single key sets up and nothing else. */
const plainKeyProviders = modelProviders.filter(
  (provider) => provider !== 'compatible' && keySettingsReady(provider, noKeySettings),
);
/* The provider's own name is the label; a map keeps the primitive's contract explicit. */
const providerLabels = Object.fromEntries(plainKeyProviders.map((name) => [name, name])) as Record<
  string,
  string
>;

export function ModelLine() {
  const models = useModels();
  const local = models.data?.localModel;
  const phase = local?.phase ?? 'off';
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<string>(plainKeyProviders[0] ?? '');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Ready is the absence of the line, not a line saying so; and a read that has not landed yet is
  // not a state to describe, so nothing is drawn until the models are known.
  if (!models.data || phase === 'ready') return null;

  const bytes = local?.model?.bytes;
  const received = (local as { receivedBytes?: number } | undefined)?.receivedBytes;
  const downloading = phase === 'off' || phase === 'waiting' || phase === 'downloading';
  const starting = phase === 'starting' || phase === 'loading';

  async function save() {
    const value = key.trim();
    if (!value) return setError('Paste the key first.');
    if (!keySettingsReady(provider as never, noKeySettings))
      return setError('This provider needs more than a key, so it is set up in Settings.');
    const formatError = modelKeyError(provider as never, value);
    if (formatError) return setError(formatError);
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/models/keys', {
        method: 'POST',
        body: JSON.stringify(keyConnection(provider as never, value, noKeySettings)),
      });
      models.update(() => result as never);
      setKey('');
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const size = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
  const progress =
    downloading && bytes
      ? received
        ? `, ${size(received)} of ${size(bytes)}`
        : `, ${size(bytes)}`
      : '';

  return (
    <div className="model-line" data-phase={phase} role="status">
      <p className="model-line-text">
        {/* The sentences come from `shared/model-status-lines`, which is also where the packaged
            walk builds the pattern it reads them with. They were written out here and matched by a
            hand-kept pair of phrases in the walk, and five walks failed on the gap between them. */}
        {downloading
          ? preparingLine(progress)
          : starting
            ? startingLine()
            : phase === 'failed'
              ? failedLine(local?.message)
              : cannotRunLine()}
      </p>
      {!downloading && !starting && (
        <>
          {open ? (
            <div className="model-line-field">
              <Select
                ariaLabel="Provider"
                value={provider}
                values={plainKeyProviders}
                labels={providerLabels}
                disabled={busy}
                onChange={(next) => setProvider(next)}
              />
              <Input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="API key"
                placeholder="Paste the key"
                value={key}
                disabled={busy}
                onChange={(event) => setKey(event.target.value)}
              />
              <Button disabled={busy} onClick={() => void save()}>
                {busy ? 'Checking…' : 'Use this key'}
              </Button>
            </div>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
              A free key takes a minute
            </Button>
          )}
          {error && (
            <p className="model-line-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}
