export interface SiteReadRequest {
  site: string;
  operation: string;
  params: Record<string, string>;
}

export interface SiteReadResult {
  site: string;
  operation: string;
  ms: number;
  tier: number;
  data: unknown;
}

export interface SiteOperation {
  site: string;
  operation: string;
  params: string[];
}

/**
 * Reads a named site through a package that ships its own site specifications.
 *
 * The specifications are the boundary: only a site and an operation the installed package declares,
 * and only an operation it marks as a read, can run. Nothing here logs in, imports cookies or opens
 * a browser.
 */
export interface SiteReads {
  read(request: SiteReadRequest, signal: AbortSignal): Promise<SiteReadResult>;
  operations(site?: string): Promise<SiteOperation[]>;
}
