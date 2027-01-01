/**
 * The senses layer, assembled.
 *
 * Everything Mute perceives is asked for here and comes back in one shape. What is
 * registered depends on the machine: the file providers always, the eye where there is
 * a Windows accessibility tree, the screen frame where there is a display, the ear
 * wherever its language pack is. A caller that asks for something this machine cannot
 * do gets a named reason, not a crash and not a silent empty result.
 */
import type { SensePlatform, Senses } from '../../ports/senses.ts';
import { BloodAsrEar, BloodAsrReader } from './bloodasr.ts';
import { EyraEye } from './eyra.ts';
import { LocalFiles, LocalImages } from './file.ts';
import { RedshotScreen } from './redshot.ts';
import { createSenses, type RegisteredSenseProvider } from './registry.ts';

export { createSenses, SenseProviderError, SenseUnavailableError } from './registry.ts';
export type { RegisteredSenseProvider } from './registry.ts';
export { BloodAsrEar, BloodAsrReader } from './bloodasr.ts';
export { EyraEye, parseEyraSnapshot } from './eyra.ts';
export { LocalFiles, LocalImages } from './file.ts';
export { hasOcrZero, normalizeOcrText } from './ocr-text.ts';
export { RedshotScreen } from './redshot.ts';
export { decideAction, decideActionFor, decideSpeech, mayShare } from './policy.ts';
export type { ActionPolicy, ActionToCheck, SenseDecision, SpeechPolicy } from './policy.ts';
export {
  digestOf,
  fromWire,
  makeObservation,
  ObservationIntegrityError,
  toWire,
} from './observation.ts';

export interface SensesEnvironment {
  /** Overridden in tests; otherwise read from the process. */
  readonly platform?: SensePlatform;
  readonly eyraBinary?: string;
  readonly eyraVersion?: string;
  readonly redshotBinary?: string;
  readonly redshotVersion?: string;
  readonly bloodasrBinary?: string;
  readonly bloodasrLanguage?: string;
  readonly bloodasrVersion?: string;
  /** Provider ids in the order they should be tried when two can do the same job. */
  readonly prefer?: readonly string[];
}

/** What this process is running on, in the contract's own words. */
export function platformOf(value: NodeJS.Platform = process.platform): SensePlatform {
  switch (value) {
    case 'win32':
      return 'windows';
    case 'darwin':
      return 'macos';
    case 'linux':
      return 'linux';
    case 'android':
      return 'android';
    default:
      return 'linux';
  }
}

export function createSensesFromEnvironment(environment: SensesEnvironment = {}): Senses {
  const providers: RegisteredSenseProvider[] = [new LocalFiles(), new LocalImages()];
  if (environment.eyraBinary) {
    providers.push(
      new EyraEye({
        binary: environment.eyraBinary,
        ...(environment.eyraVersion ? { version: environment.eyraVersion } : {}),
      }),
    );
  }
  if (environment.redshotBinary) {
    providers.push(
      new RedshotScreen({
        binary: environment.redshotBinary,
        ...(environment.redshotVersion ? { version: environment.redshotVersion } : {}),
      }),
    );
  }
  if (environment.bloodasrBinary) {
    const options = {
      binary: environment.bloodasrBinary,
      language: environment.bloodasrLanguage ?? 'ar',
      ...(environment.bloodasrVersion ? { version: environment.bloodasrVersion } : {}),
    };
    providers.push(new BloodAsrReader(options), new BloodAsrEar(options));
  }
  return createSenses({
    providers,
    platform: environment.platform ?? platformOf(),
    prefer: environment.prefer ?? [
      'eyra',
      'redshot',
      'bloodasr',
      'bloodasr-audio',
      'file',
      'file-image',
    ],
  });
}
