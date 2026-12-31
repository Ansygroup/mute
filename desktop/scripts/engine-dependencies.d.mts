// The dependency copy list the packaged engine reads. The script stays JavaScript because the
// desktop build runs it under plain node; this file is only what the type checker needs to see.
export function copyBundleSource(
  source: string,
  target: string,
  filter?: (path: string) => boolean,
): Promise<void>;
export function onnxWasmShipped(normalized: string): boolean;
export function canvasShipped(normalized: string): boolean;
export function copyEngineDependencies(options: {
  root: string;
  target: string;
  platform?: string;
  arch?: string;
}): Promise<void>;
