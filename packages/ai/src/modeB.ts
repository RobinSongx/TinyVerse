import { buildPhotoRenderPrompt } from './postprocess/imageSanitizer';
import { createMockProvider } from './providers/mock';
import { createAiProviderRouter } from './providers/router';
import type { AiProvider, ModeBInput, ModeBResult } from './types';

function resolveProviderChain(input: ModeBInput): AiProvider[] {
  let chain: AiProvider[];
  if (input.providers && input.providers.length > 0) {
    chain = [...input.providers];
  } else if (input.provider) {
    chain = [input.provider, ...(input.fallbackProviders ?? [])];
  } else {
    chain = createAiProviderRouter(input.env).getFallbackChain();
  }

  if (input.includeMockFallback !== false && !chain.some((p) => p.name === 'mock')) {
    chain.push(createMockProvider());
  }
  return chain;
}

/**
 * Mode B (3D-to-Photo) img2img preview pipeline:
 * Routes a clean 3D snapshot frame through primary -> fallback -> offline mock providers
 * and returns a valid rendered image buffer with fallback diagnostics.
 */
export async function runModeBPreview(input: ModeBInput): Promise<ModeBResult> {
  if (!Buffer.isBuffer(input.imageBuffer) || input.imageBuffer.length === 0) {
    throw new Error('Mode B preview requires a non-empty input imageBuffer');
  }

  const warnings: string[] = [];
  const prompt = buildPhotoRenderPrompt(input.spec, input.promptPack, input.prompt);
  const chain = resolveProviderChain(input);

  for (const provider of chain) {
    if (!provider.renderPhotoPreview) {
      warnings.push(`provider "${provider.name}" does not support Mode B photo rendering; skipping`);
      continue;
    }
    try {
      const rendered = await provider.renderPhotoPreview({
        imageBuffer: input.imageBuffer,
        mimeType: input.mimeType ?? 'image/png',
        spec: input.spec,
        promptPack: input.promptPack,
        prompt,
        negativePrompt: input.negativePrompt ?? input.promptPack?.negativePrompt,
        size: input.size,
      });
      return {
        imageBuffer: rendered.imageBuffer,
        mimeType: rendered.mimeType,
        providerUsed: provider.name,
        warnings,
      };
    } catch (err) {
      warnings.push(
        `provider "${provider.name}" Mode B render failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  throw new Error(`All Mode B providers failed: ${warnings.join(' | ')}`);
}
