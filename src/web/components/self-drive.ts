import { useEffect, useState } from 'react';

/** How often the panel asks whether Mute is inside its own window. */
export const SELF_DRIVE_POLL_MS = 2_000;

/**
 * What a settings surface knows about Mute driving its own window: whether it is in there now, and
 * which of the three surfaces the owner has widened for a while.
 *
 * It lives here rather than inside the Settings page because two things read it - the page that is
 * being deleted and the panel that replaces it - and because a rule about what Mute may touch is
 * not a layout detail.
 */
export type SelfDrive = {
  driving: boolean;
  widened: { rules: boolean; computer: boolean; privacy: boolean };
};

export const selfDriveIdle: SelfDrive = {
  driving: false,
  widened: { rules: false, computer: false, privacy: false },
};

/**
 * The line shown while Mute is driving, naming the surfaces that are off and saying what the owner
 * can do about it: a control that is off with no way out reads as a product that has hung. A
 * surface the owner has widened is not named, because Mute may use that one.
 */
export function selfDriveNotice(selfDrive: SelfDrive) {
  const off = [
    selfDrive.widened.rules ? null : 'Rules',
    selfDrive.widened.computer ? null : 'Computer use',
    selfDrive.widened.privacy ? null : 'Privacy & data',
  ].filter((name): name is string => Boolean(name));
  if (!off.length) return '';
  const named =
    off.length === 1 ? off[0] : `${off.slice(0, -1).join(', ')} and ${off[off.length - 1]}`;
  return `Mute is driving these settings right now, so ${named} ${off.length === 1 ? 'is' : 'are'} off until it stops. If it looks stuck, stop the task from its card in chat.`;
}

/**
 * Whether Mute is inside its own window right now.
 *
 * Polled rather than read once, because a window that was already open when the driving started
 * would otherwise never learn it. The answer comes from the server's own record of Mute's last
 * step, so a surface cannot make itself look driven and a driver cannot make itself look idle.
 */
export function useSelfDrive(open: boolean) {
  const [state, setState] = useState<SelfDrive>(selfDriveIdle);
  useEffect(() => {
    if (!open) {
      setState(selfDriveIdle);
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      void fetch('/api/computer-use', { headers: { accept: 'application/json' } })
        .then((response) => (response.ok ? response.json() : null))
        .then((status: Partial<SelfDrive> | null) => {
          if (active && status)
            setState({
              driving: status.driving === true,
              widened: { ...selfDriveIdle.widened, ...status.widened },
            });
        })
        .catch(() => {})
        .finally(() => {
          if (active) timer = setTimeout(poll, SELF_DRIVE_POLL_MS);
        });
    };
    poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [open]);
  return state;
}
