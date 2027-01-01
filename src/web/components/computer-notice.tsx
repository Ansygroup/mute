import { useEffect, useState } from 'react';
import { Button, Dialog, DialogContent, DialogTitle } from './ui';
import {
  chooseDesktopComputerFolder,
  desktopStatus,
  importDesktopRuntime,
  installDesktopWsl,
  retryDesktopComputer,
  subscribeDesktopStatus,
  type DesktopStatus,
} from '../lib/desktop';

/**
 * A missing capability is a pill, not a card.
 *
 * The card at the top right is for what blocks the page's own question. Losing the private computer
 * blocks nothing on this screen - chat, apps and schedules keep working - so it arrives as a pill in
 * the status column, in words rather than a dot, and opens to the reason when someone asks. A person
 * who never opens it still knows Mute cannot drive their computer.
 *
 * The pill is presentational on purpose: the reason and the actions live in the dialog, and both are
 * reachable without a desktop runtime, which is what lets the states be checked without one.
 */
export function ComputerPill({
  message,
  label,
  busy = false,
  failed,
  open,
  onOpenChange,
  onAct,
  onDismiss,
}: {
  message: string;
  label: string;
  busy?: boolean;
  failed?: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  onAct(): void;
  onDismiss(): void;
}) {
  return (
    <>
      <button
        type="button"
        className="computer-pill"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => onOpenChange(true)}
      >
        Browser and workspace unavailable
      </button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="computer-pill-dialog" aria-describedby={undefined}>
          <DialogTitle>Mute’s browser and workspace aren’t available</DialogTitle>
          <p role="alert">{message}</p>
          <p>Chat, your apps and schedules keep working.</p>
          {failed && <p role="alert">{failed}</p>}
          <div className="desktop-update-toast-actions">
            <Button type="button" size="sm" disabled={busy} onClick={onAct}>
              {busy ? 'Please wait…' : label}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                onDismiss();
                onOpenChange(false);
              }}
            >
              Not now
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ComputerNotice() {
  const [status, setStatus] = useState<DesktopStatus>();
  const [dismissed, setDismissed] = useState<string>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    let received = false;
    const unsubscribe = subscribeDesktopStatus((value) => {
      received = true;
      setStatus(value);
    });
    void desktopStatus()
      ?.then((value) => {
        if (!received) setStatus(value);
      })
      .catch(() => {});
    return unsubscribe;
  }, []);

  const runtime = status?.runtime;
  const message = runtime?.message ?? '';
  if (status?.phase !== 'ready' || runtime?.phase !== 'error' || dismissed === message) return null;

  const [label, action] = runtime.needsWsl
    ? ['Install WSL', installDesktopWsl]
    : runtime.needsStorage
      ? ['Choose folder', chooseDesktopComputerFolder]
      : runtime.needsRuntimeArchive
        ? ['Choose Runtime pack', importDesktopRuntime]
        : ['Try again', retryDesktopComputer];

  const act = () => {
    setBusy(true);
    setFailed(undefined);
    void action()
      .catch((error: Error) => setFailed(error.message))
      .finally(() => setBusy(false));
  };

  return (
    <ComputerPill
      message={message}
      label={label}
      busy={busy}
      failed={failed}
      open={open}
      onOpenChange={setOpen}
      onAct={act}
      onDismiss={() => setDismissed(message)}
    />
  );
}
