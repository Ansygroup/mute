import { mkdir, readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { runProcess, serviceEnvironment } from './process.ts';
import type {
  SiteOperation,
  SiteReadRequest,
  SiteReadResult,
  SiteReads,
} from '../ports/site-reads.ts';

/*
 * Reads a site through the installed api-anything package and nothing else.
 *
 * The package's own sites/ directory is the allow list: a site or operation it does not declare is
 * refused before anything runs, and an operation it does not mark readOnly is refused too. The child
 * process gets a clean environment with local-only mode set, so no browser, session or cookie store
 * opens, and its state lives under the app's own data directory.
 */
const sitePattern = /^[a-z0-9][a-z0-9-]{0,40}$/;
const operationPattern = /^[A-Za-z][A-Za-z0-9]{0,40}$/;
const maxChars = 8000;
const maxParamChars = 400;
const maxBytes = 400_000;
const timeoutMs = 25_000;

interface SpecParameter {
  name: string;
  required?: boolean;
  pattern?: string;
}

interface SpecOperation {
  name: string;
  readOnly?: boolean;
  params?: SpecParameter[];
}

interface SpecSite {
  name: string;
  operations?: SpecOperation[];
}

type SiteTable = Map<string, Map<string, SpecOperation>>;

function installedRoot() {
  const require = createRequire(import.meta.url);
  return dirname(dirname(require.resolve('api-anything')));
}

async function readSpecs(root: string): Promise<SiteTable> {
  const directory = join(root, 'sites');
  const names = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
  const table: SiteTable = new Map();
  for (const name of names) {
    const parsed = JSON.parse(await readFile(join(directory, name), 'utf8')) as SpecSite;
    if (!parsed?.name || !Array.isArray(parsed.operations)) continue;
    table.set(
      parsed.name,
      new Map(parsed.operations.filter((one) => one?.name).map((one) => [one.name, one])),
    );
  }
  return table;
}

function argument(request: SiteReadRequest, operation: SpecOperation) {
  const declared = new Map((operation.params ?? []).map((one) => [one.name, one]));
  for (const [name, value] of Object.entries(request.params)) {
    const parameter = declared.get(name);
    if (!parameter)
      throw new Error(`Site read refused: ${request.site} ${request.operation} takes no ${name}.`);
    if (typeof value !== 'string' || value.length === 0 || value.length > maxParamChars) {
      throw new Error(`Site read refused: ${name} is not a usable value.`);
    }
    if (value.startsWith('-')) throw new Error(`Site read refused: ${name} starts like a flag.`);
    if (parameter.pattern && !new RegExp(parameter.pattern).test(value)) {
      throw new Error(`Site read refused: ${name} does not match the shape this operation takes.`);
    }
  }
  for (const parameter of declared.values()) {
    if (parameter.required && !request.params[parameter.name]) {
      throw new Error(
        `Site read refused: ${request.site} ${request.operation} needs ${parameter.name}.`,
      );
    }
  }
  return Object.entries(request.params).map(([name, value]) => `${name}=${value}`);
}

export function createApiAnything(options: {
  stateDir: string;
  root?: string;
  run?: typeof runProcess;
}): SiteReads {
  let table: Promise<SiteTable> | undefined;
  const specs = () => (table ??= readSpecs(options.root ?? installedRoot()));

  return {
    async operations(site) {
      const sites = await specs();
      const chosen = site ? [...(sites.has(site) ? [site] : [])] : [...sites.keys()].sort();
      return chosen.flatMap((name) =>
        [...(sites.get(name) ?? [])]
          .filter(([, operation]) => operation.readOnly === true)
          .map(([operation, spec]) => ({
            site: name,
            operation,
            params: (spec.params ?? []).map((one) => one.name),
          })),
      );
    },

    async read(request, signal): Promise<SiteReadResult> {
      signal.throwIfAborted();
      if (!sitePattern.test(request.site))
        throw new Error('Site read refused: that site name is not a site.');
      if (!operationPattern.test(request.operation)) {
        throw new Error('Site read refused: that operation name is not an operation.');
      }
      const sites = await specs();
      const site = sites.get(request.site);
      if (!site)
        throw new Error(`Site read refused: ${request.site} is not in the installed site list.`);
      const operation = site.get(request.operation);
      if (!operation) {
        throw new Error(`Site read refused: ${request.site} has no ${request.operation}.`);
      }
      if (operation.readOnly !== true) {
        throw new Error(`Site read refused: ${request.site} ${request.operation} is not a read.`);
      }
      const args = [
        join(options.root ?? installedRoot(), 'dist', 'cli.js'),
        'call',
        request.site,
        request.operation,
        ...argument(request, operation),
        '--max-tier',
        '1',
        '--max-chars',
        String(maxChars),
      ];
      await mkdir(options.stateDir, { recursive: true });
      const run = options.run ?? runProcess;
      const result = await run(process.execPath, args, {
        env: {
          ...serviceEnvironment(),
          HOME: options.stateDir,
          API_ANYTHING_HOME: options.stateDir,
          API_ANYTHING_LOCAL_ONLY: '1',
        },
        signal,
        timeoutMs,
        maxBytes,
      });
      let parsed: { ok?: boolean; class?: string; data?: unknown; ms?: number; tier?: number };
      try {
        parsed = JSON.parse(result.stdout) as typeof parsed;
      } catch {
        throw new Error('Site read failed: the reader returned no answer.');
      }
      if (parsed.ok !== true) {
        throw new Error(
          `Site read failed: ${typeof parsed.class === 'string' ? parsed.class : 'error'}.`,
        );
      }
      if (typeof parsed.tier === 'number' && parsed.tier > 1) {
        throw new Error('Site read failed: that operation needs a browser.');
      }
      return {
        site: request.site,
        operation: request.operation,
        ms: typeof parsed.ms === 'number' ? parsed.ms : 0,
        tier: typeof parsed.tier === 'number' ? parsed.tier : 1,
        data: parsed.data ?? null,
      };
    },
  };
}
