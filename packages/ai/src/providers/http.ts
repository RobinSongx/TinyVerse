export const DEFAULT_API_TIMEOUT_MS = 60_000;
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 30_000;

export function assertAllowedImageUrl(
  rawUrl: string,
  providerName: string,
  allowInsecureHttp = false,
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${providerName} returned an invalid image URL`);
  }
  if (parsed.protocol === 'https:') {
    return parsed.toString();
  }
  if (parsed.protocol === 'http:' && allowInsecureHttp) {
    return parsed.toString();
  }
  throw new Error(
    `${providerName} returned a non-HTTPS image URL (protocol "${parsed.protocol}"); set allowInsecureHttp: true only for local dev`,
  );
}

export function createTimeoutSignal(timeoutMs: number): AbortSignal {
  return AbortSignal.timeout(timeoutMs);
}
