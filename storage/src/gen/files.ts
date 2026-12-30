import type { S3Client } from '@aws-sdk/client-s3';

/**
 * Where assets are kept: a private R2 bucket, apart from the public one recipe
 * screenshots live in (../r2.ts), read through signed addresses that run out.
 */
export interface AssetFiles {
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  has(key: string): Promise<boolean>;
  /** Of files nothing leads to any more. */
  remove(keys: string[]): Promise<void>;
  /** An address a browser or a model can read. `download`: saved under this name. */
  url(key: string, download?: string): Promise<string>;
}

const STEP_S = 30 * 60;
const EXPIRES_S = 2 * 60 * 60;

/**
 * Signed as of the last half hour, so an address stays the same for that long and a
 * browser can keep the picture. It is good for at least another hour and a half.
 */
export const signingDate = (now: number): Date => new Date(Math.floor(now / 1000 / STEP_S) * STEP_S * 1000);

export function attachment(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function assetFilesConfigured(env = process.env): boolean {
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_ASSETS_BUCKET);
}

/** Null when no bucket is set up. */
export function createR2Files(env = process.env, now: () => number = Date.now): AssetFiles | null {
  if (!assetFilesConfigured(env)) return null;
  const Bucket = env.R2_ASSETS_BUCKET!;
  let client: Promise<S3Client> | null = null;
  const s3 = () =>
    (client ??= import('@aws-sdk/client-s3').then(
      ({ S3Client }) =>
        new S3Client({
          region: 'auto',
          endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
          credentials: { accessKeyId: env.R2_ACCESS_KEY_ID!, secretAccessKey: env.R2_SECRET_ACCESS_KEY! },
        }),
    ));
  return {
    async put(Key, Body, ContentType) {
      const { PutObjectCommand } = await import('@aws-sdk/client-s3');
      await (await s3()).send(new PutObjectCommand({ Bucket, Key, Body, ContentType, CacheControl: 'private, max-age=31536000, immutable' }));
    },
    async get(Key) {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      const { Body } = await (await s3()).send(new GetObjectCommand({ Bucket, Key }));
      return Buffer.from(await Body!.transformToByteArray());
    },
    async has(Key) {
      const { HeadObjectCommand } = await import('@aws-sdk/client-s3');
      try {
        await (await s3()).send(new HeadObjectCommand({ Bucket, Key }));
        return true;
      } catch (err) {
        if ((err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false;
        throw err;
      }
    },
    async remove(keys) {
      const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
      const client = await s3();
      await Promise.all(keys.map((Key) => client.send(new DeleteObjectCommand({ Bucket, Key }))));
    },
    async url(Key, download) {
      const [{ GetObjectCommand }, { getSignedUrl }] = await Promise.all([import('@aws-sdk/client-s3'), import('@aws-sdk/s3-request-presigner')]);
      const command = new GetObjectCommand({ Bucket, Key, ...(download ? { ResponseContentDisposition: attachment(download) } : {}) });
      return getSignedUrl(await s3(), command, { expiresIn: EXPIRES_S, signingDate: signingDate(now()) });
    },
  };
}
