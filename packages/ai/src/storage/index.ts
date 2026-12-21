import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { S3StorageConfig, StorageAdapter, StorageConfig } from '../types';

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

export interface AwsV4SignInput {
  url: string;
  body: Buffer;
  contentType: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  service?: string;
  now?: Date;
}

/**
 * Computes AWS Signature Version 4 headers for a single S3-compatible PUT request.
 */
export function signAwsV4Put(input: AwsV4SignInput): Record<string, string> {
  const {
    url,
    body,
    contentType,
    accessKeyId,
    secretAccessKey,
    region = 'auto',
    service = 's3',
    now = new Date(),
  } = input;

  const parsed = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${parsed.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    parsed.pathname,
    parsed.search ? parsed.search.slice(1) : '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    'Content-Type': contentType,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function sanitizeSegment(raw: string): string {
  if (
    !raw ||
    raw === '.' ||
    raw === '..' ||
    raw.includes('/') ||
    raw.includes('\\') ||
    raw.includes('..')
  ) {
    throw new Error(`Invalid storage path segment: "${raw}"`);
  }
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error(`Invalid storage path segment: "${raw}"`);
  }
  return cleaned;
}

export function createMemoryStorageAdapter(): StorageAdapter {
  return {
    mode: 'memory',
    async putObject(_keyPrefix, _filename, buffer, contentType) {
      return `data:${contentType};base64,${buffer.toString('base64')}`;
    },
  };
}

export function createLocalStorageAdapter(
  localDir: string,
  publicBaseUrl = '/api/generated',
): StorageAdapter {
  const rootDir = resolve(localDir);
  mkdirSync(rootDir, { recursive: true });
  const base = publicBaseUrl.replace(/\/$/, '');

  return {
    mode: 'local',
    async putObject(keyPrefix, filename, buffer) {
      const safePrefix = sanitizeSegment(keyPrefix);
      const safeFile = sanitizeSegment(filename);
      const dir = resolve(rootDir, safePrefix);
      if (!dir.startsWith(`${rootDir}${sep}`) && dir !== rootDir) {
        throw new Error(`Storage path escapes root directory: "${keyPrefix}"`);
      }
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, safeFile), buffer);
      return `${base}/${safePrefix}/${safeFile}`;
    },
  };
}

export function createS3StorageAdapter(
  config: S3StorageConfig,
  fetchImpl: typeof fetch = fetch,
): StorageAdapter {
  const endpoint = config.endpoint.replace(/\/$/, '');
  const pubBase = config.publicBaseUrl.replace(/\/$/, '');
  const prefix = (config.prefix ?? 'scenes').replace(/^\/|\/$/g, '');
  const region = config.region || 'auto';

  return {
    mode: 's3',
    async putObject(keyPrefix, filename, buffer, contentType) {
      const safePrefix = sanitizeSegment(keyPrefix);
      const safeFile = sanitizeSegment(filename);
      const key = `${prefix}/${safePrefix}/${safeFile}`;
      const url = `${endpoint}/${encodeURIComponent(config.bucket)}/${key}`;
      const headers = signAwsV4Put({
        url,
        body: buffer,
        contentType,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        region,
      });
      const res = await fetchImpl(url, {
        method: 'PUT',
        headers: { ...headers, 'Cache-Control': 'public, max-age=31536000, immutable' },
        body: new Uint8Array(buffer),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`S3 PUT ${key} HTTP ${res.status}: ${txt.slice(0, 180)}`);
      }
      return `${pubBase}/${key}`;
    },
  };
}

function hasCompleteS3Config(s3: Partial<S3StorageConfig> | undefined): s3 is S3StorageConfig {
  return Boolean(
    s3?.endpoint && s3?.bucket && s3?.accessKeyId && s3?.secretAccessKey && s3?.publicBaseUrl,
  );
}

/**
 * Creates a storage adapter (`s3`, `local`, or `memory`) with zero third-party SDK dependencies.
 */
export function createStorageAdapter(config: StorageConfig = {}): StorageAdapter {
  const driver = config.driver;
  if (driver === 's3') {
    if (!hasCompleteS3Config(config.s3)) {
      throw new Error('Complete S3 configuration (endpoint, bucket, keys, publicBaseUrl) is required for driver="s3"');
    }
    return createS3StorageAdapter(config.s3, config.fetchImpl);
  }
  if (driver === 'memory') {
    return createMemoryStorageAdapter();
  }
  if (driver === 'local') {
    return createLocalStorageAdapter(config.localDir ?? './.tinyverse-assets', config.publicBaseUrl);
  }
  if (hasCompleteS3Config(config.s3)) {
    return createS3StorageAdapter(config.s3, config.fetchImpl);
  }
  if (config.localDir) {
    return createLocalStorageAdapter(config.localDir, config.publicBaseUrl);
  }
  return createMemoryStorageAdapter();
}
