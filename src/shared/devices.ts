// Paired devices: registry, capability checks, and a command gate.
// Pure logic. Sensitive commands (unlock, send-as-owner, wipe, camera)
// never pass without explicit owner approval bound to device + command;
// unknown capabilities fail closed.

export type DeviceKind = 'phone' | 'laptop' | 'watch' | 'other';

export interface Device {
  id: string;
  name: string;
  kind: DeviceKind;
  capabilities: string[];
  lastSeenAt: number;
  paired: boolean;
}

export const SENSITIVE_COMMANDS = new Set([
  'unlock',
  'send_message',
  'wipe',
  'camera_capture',
  'microphone_record',
  'location_live',
]);

export function registerDevice(
  devices: Device[],
  device: Device,
): Device[] {
  if (!device.id.trim()) throw new Error('device id is required');
  if (devices.some((d) => d.id === device.id)) throw new Error(`duplicate device id: ${device.id}`);
  return [...devices, { ...device, capabilities: [...new Set(device.capabilities)] }];
}

export function isStale(device: Device, now: number, staleMs: number): boolean {
  return now - device.lastSeenAt >= staleMs;
}

export type CommandDecision =
  | { allowed: true }
  | { allowed: false; reason: 'unpaired' | 'stale' | 'capability-missing' | 'approval-required' };

export function decideCommand(
  device: Device,
  command: string,
  opts: { now: number; staleMs: number; approved?: { deviceId: string; command: string } | null },
): CommandDecision {
  if (!device.paired) return { allowed: false, reason: 'unpaired' };
  if (!device.capabilities.includes(command)) return { allowed: false, reason: 'capability-missing' };
  if (isStale(device, opts.now, opts.staleMs)) return { allowed: false, reason: 'stale' };
  if (SENSITIVE_COMMANDS.has(command)) {
    const a = opts.approved;
    if (!a || a.deviceId !== device.id || a.command !== command) {
      return { allowed: false, reason: 'approval-required' };
    }
  }
  return { allowed: true };
}

export function devicesWithCapability(devices: Device[], capability: string, now: number, staleMs: number): Device[] {
  return devices
    .filter((d) => d.paired && d.capabilities.includes(capability) && !isStale(d, now, staleMs))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}
