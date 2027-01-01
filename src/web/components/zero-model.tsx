import { useModels } from '../hooks/use-models';

/*
 * Zero is the model. There is no list of vendors to choose from and nothing to install: this page
 * says which model is running, whether it is answering, and what it is waiting for when it is not.
 *
 * The provider menu that used to live here came from the app Mute was forked from. A person opening
 * Settings does not recognise a vendor list as one of their settings, and the decision was reversed:
 * one model, named, with its state - not a catalogue.
 */

const PHASE_WORD: Record<string, string> = {
  off: 'Not set up yet',
  waiting: 'Waiting to start',
  downloading: 'Downloading',
  starting: 'Starting',
  loading: 'Loading',
  ready: 'Answering',
  'cannot-run': 'Cannot run on this computer',
  failed: 'Not answering',
};

export function ZeroModelSettings() {
  const models = useModels();
  const local = models.data?.localModel;
  const phase = local?.phase ?? 'off';
  const ready = phase === 'ready';
  const word = PHASE_WORD[phase] ?? 'Not answering';
  const name = local?.model?.name;

  return (
    <>
      <section className="account-region">
        <div className="account-preference-row">
          <span>The model</span>
          <span className="field-hint">{name ?? 'Zero'}</span>
        </div>
        <div className="account-preference-row">
          <span>Is it answering</span>
          <span className="field-hint" data-state={ready ? 'ready' : 'not-ready'}>
            {word}
          </span>
        </div>
        {!ready && local?.message ? <p className="field-hint">{local.message}</p> : null}
        {models.error ? (
          <p className="field-hint" role="alert">
            {models.error}
          </p>
        ) : null}
        <div className="account-preference-row">
          <span>Check again</span>
          <button
            type="button"
            className="button"
            disabled={models.loading || models.busy}
            onClick={() => void models.refresh()}
          >
            {models.loading ? 'Checking…' : 'Check now'}
          </button>
        </div>
      </section>
      {local?.model ? (
        <section className="account-region">
          <p className="field-hint">
            {local.model.name} runs on this computer, {Math.round(local.model.bytes / 1e9)} GB on
            disk, {Math.round(local.model.contextTokens / 1000)}k of context, {local.model.license}.
          </p>
        </section>
      ) : null}
    </>
  );
}
