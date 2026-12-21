import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { buildStickerSheetPng, buildWrapPng } from './postprocess/atlasProcessor';
import {
  assembleTinySceneSpecWithWarnings,
  sanitizeInputImage,
} from './postprocess/imageSanitizer';
import { createAiProviderRouter } from './providers/router';
import { createStorageAdapter } from './storage/index';
import type { ModeAAssets, ModeAInput, ModeAResult } from './types';

async function withOneRetry<T>(
  fn: () => Promise<T>,
  label: string,
  warnings: string[],
): Promise<T | null> {
  try {
    return await fn();
  } catch (err1) {
    const msg1 = err1 instanceof Error ? err1.message : String(err1);
    warnings.push(`${label} generation failed on first attempt, retrying once: ${msg1}`);
    try {
      return await fn();
    } catch (err2) {
      const msg2 = err2 instanceof Error ? err2.message : String(err2);
      warnings.push(
        `${label} generation failed after retry, degrading gracefully to fallback material: ${msg2}`,
      );
      return null;
    }
  }
}

/**
 * Mode A (Asset-in-3D) dual-stage pipeline:
 * 1. Sanitize photo & run VLM analysis -> emit immediate valid `previewSpec` via `onPreviewSpec`.
 * 2. Run wrap, 3x2 sticker sheet, and optional topper texture generation in parallel (1x retry each).
 * 3. Feather cylindrical wrap seams, chroma-key/repack sticker sheets, persist assets, and validate `finalSpec`.
 */
export async function runModeAPipeline(input: ModeAInput): Promise<ModeAResult> {
  const warnings: string[] = [];
  const id = input.id ?? randomBytes(6).toString('hex');
  const provider = input.provider ?? createAiProviderRouter(input.env);
  const storage =
    input.storage ??
    createStorageAdapter(
      input.outputDir
        ? { driver: 'local', localDir: input.outputDir, publicBaseUrl: input.publicBaseUrl }
        : { driver: 'memory' },
    );

  const sanitizedPhoto = input.photoBuffer
    ? await sanitizeInputImage(input.photoBuffer, { mimeType: input.mimeType })
    : undefined;

  const hints = input.hints ?? {};
  const plan =
    sanitizedPhoto && !input.prompt
      ? await provider.analyzePhoto(sanitizedPhoto, hints)
      : provider.analyzeInput
        ? await provider.analyzeInput({ photoBuffer: sanitizedPhoto, prompt: input.prompt, hints })
        : sanitizedPhoto
          ? await provider.analyzePhoto(sanitizedPhoto, {
              ...hints,
              ...(input.prompt ? { userPrompt: input.prompt } : {}),
            })
          : (warnings.push(
              `provider "${provider.name}" lacks analyzeInput for prompt-only input; using offline mock planner`,
            ),
            await createAiProviderRouter({ AI_PROVIDER: 'mock' }).analyzeInput!({
              prompt: input.prompt,
              hints,
            }));

  if (plan.warnings && plan.warnings.length > 0) {
    warnings.push(...plan.warnings);
  }

  const assembleOptions = {
    wrapSurfaceId: input.wrapSurfaceId,
    topperSurfaceId: input.topperSurfaceId,
    defaultStickers: input.defaultStickers,
    defaultAttachments: input.defaultAttachments,
  };

  // Stage 1: Emit valid skeleton previewSpec immediately before expensive image generation starts
  const previewSpec = assembleTinySceneSpecWithWarnings(plan, id, {}, assembleOptions).spec;
  input.onPreviewSpec?.(previewSpec);

  // Stage 2: Parallel asset generation with 1x retry + independent graceful degradation
  const wantTopper =
    Boolean(provider.generateTopperTexture) &&
    (input.generateTopperTexture ?? plan.topper?.type === 'foil_seal');

  const [rawWrap, rawStickers, rawTopper] = await Promise.all([
    withOneRetry(() => provider.generateSurfaceWrap(plan, sanitizedPhoto), 'wrap', warnings),
    withOneRetry(() => provider.generateStickerSheet(plan, sanitizedPhoto), 'sticker sheet', warnings),
    wantTopper
      ? withOneRetry(() => provider.generateTopperTexture!(plan, sanitizedPhoto), 'topper texture', warnings)
      : Promise.resolve(null),
  ]);

  // Stage 3: Post-process & persist succeeded assets
  const assets: ModeAAssets = {
    wrapUrl: null,
    stickerSheetUrl: null,
    topperUrl: null,
    specUrl: null,
  };

  if (rawWrap) {
    try {
      const wrapPng = await buildWrapPng(rawWrap, {
        width: 1024,
        height: 512,
        featherPx: 64,
        ...input.wrapOptions,
      });
      assets.wrapUrl = await storage.putObject(id, 'wrap.png', wrapPng, 'image/png');
    } catch (err) {
      warnings.push(
        `wrap post-processing failed, degrading to solid color: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (rawStickers) {
    try {
      const sheet = await buildStickerSheetPng(rawStickers, {
        cols: 3,
        rows: 2,
        size: 1024,
        keyHex: plan.chromaKey,
        strokePx: 2,
        removeInteriorHoles: true,
        ...input.stickerOptions,
      });
      const weakCells = sheet.cells.filter((c) => c.opaqueRatio < 0.01 || c.edgeTouchRatio > 0.15);
      if (weakCells.length > 0) {
        warnings.push(`sticker sheet has ${weakCells.length} weak/edge-clipped cell(s)`);
      }
      assets.stickerSheetUrl = await storage.putObject(id, 'stickers.png', sheet.png, 'image/png');
    } catch (err) {
      warnings.push(
        `sticker sheet post-processing failed, degrading to default stickers: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (rawTopper) {
    try {
      const topperPng = await sharp(rawTopper)
        .resize(512, 512, { fit: 'cover', position: 'center' })
        .png({ compressionLevel: 9, quality: 92 })
        .toBuffer();
      assets.topperUrl = await storage.putObject(id, 'topper.png', topperPng, 'image/png');
    } catch (err) {
      warnings.push(
        `topper texture post-processing failed, omitting topper map: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const assembled = assembleTinySceneSpecWithWarnings(plan, id, assets, assembleOptions);
  for (const w of assembled.warnings) {
    warnings.push(`spec validation: ${w}`);
  }

  if (storage.mode !== 'memory') {
    assets.specUrl = await storage.putObject(
      id,
      'spec.json',
      Buffer.from(JSON.stringify(assembled.spec, null, 2)),
      'application/json; charset=utf-8',
    );
  }

  return {
    id,
    providerUsed: provider.name,
    previewSpec,
    finalSpec: assembled.spec,
    assets,
    warnings,
  };
}
