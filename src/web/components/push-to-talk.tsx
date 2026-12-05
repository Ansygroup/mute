import { Button } from './ui';
import { Mic } from './icons';
import { usePushToTalk } from '../hooks/use-push-to-talk';

/**
 * Push to talk: hold the button to speak and the words appear in the draft as they are heard.
 * It sits beside the existing recorder and does not replace it. Hidden entirely unless live
 * transcription is switched on for this build.
 */
export function PushToTalk({ enabled, onText }: { enabled: boolean; onText(text: string): void }) {
  const talk = usePushToTalk({ onText });
  if (!talk.available || !enabled) return null;
  const release = () => {
    if (talk.recording) void talk.stop();
  };
  return (
    <span className="push-to-talk">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={talk.recording ? 'Stop push to talk' : 'Push to talk'}
        aria-pressed={talk.recording}
        title={talk.recording ? 'Recording. Press again to stop.' : 'Hold to talk'}
        onPointerDown={(event) => {
          event.preventDefault();
          if (!talk.recording) void talk.start();
        }}
        onPointerUp={release}
        onPointerLeave={release}
        onKeyDown={(event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            if (!talk.recording) void talk.start();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            if (talk.recording) void talk.stop();
          }
        }}
      >
        <Mic size={16} />
      </Button>
      {talk.recording && (
        <span className="push-to-talk-live" role="status" aria-live="polite">
          <span className="push-to-talk-dot" aria-hidden="true" />
          {`Recording ${talk.seconds}s`}
        </span>
      )}
      {talk.error && (
        <span className="push-to-talk-error" role="alert">
          {talk.error}
        </span>
      )}
    </span>
  );
}
