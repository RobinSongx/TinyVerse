import type { AiProvider, AiProviderRouter, ProviderName, RouterOptions } from '../types';
import { createDashScopeProvider } from './dashscope';
import { createGeminiProvider } from './gemini';
import { createMockProvider } from './mock';
import { createOpenAiProvider } from './openai';

const AUTO_PRIORITY: ReadonlyArray<Exclude<ProviderName, 'mock'>> = ['dashscope', 'gemini', 'openai'];

function buildRealProvider(
  name: Exclude<ProviderName, 'mock'>,
  env: Record<string, string | undefined>,
  options: RouterOptions,
): AiProvider | null {
  if (name === 'dashscope') {
    const apiKey = env.DASHSCOPE_API_KEY?.trim();
    if (!apiKey) return null;
    return createDashScopeProvider({
      apiKey,
      baseUrl: env.DASHSCOPE_BASE_URL,
      region: env.DASHSCOPE_REGION,
      vlmModel: env.DASHSCOPE_VLM_MODEL,
      imageModel: env.DASHSCOPE_IMAGE_MODEL,
      fetchImpl: options.fetchImpl,
    });
  }
  if (name === 'gemini') {
    const apiKey = env.GEMINI_API_KEY?.trim();
    if (!apiKey) return null;
    return createGeminiProvider({
      apiKey,
      vlmModel: env.GEMINI_VLM_MODEL,
      imageModel: env.GEMINI_IMAGE_MODEL,
      fetchImpl: options.fetchImpl,
    });
  }
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  return createOpenAiProvider({
    apiKey,
    baseUrl: env.OPENAI_BASE_URL,
    vlmModel: env.OPENAI_VLM_MODEL,
    imageModel: env.OPENAI_IMAGE_MODEL,
    fetchImpl: options.fetchImpl,
  });
}

function requiredEnvKey(name: Exclude<ProviderName, 'mock'>): string {
  if (name === 'dashscope') return 'DASHSCOPE_API_KEY';
  if (name === 'gemini') return 'GEMINI_API_KEY';
  return 'OPENAI_API_KEY';
}

/**
 * Provider-agnostic router selecting DashScope -> Gemini -> OpenAI -> offline Mock
 * in `auto` mode, or honoring an explicit `AI_PROVIDER` (`TINYVERSE_AI_PROVIDER`) value.
 */
export function createAiProviderRouter(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
  options: RouterOptions = {},
): AiProviderRouter {
  const mode = (env.AI_PROVIDER ?? env.TINYVERSE_AI_PROVIDER ?? 'auto').trim().toLowerCase();
  const mock = createMockProvider();
  const ordered: AiProvider[] = [];

  if (mode === 'mock') {
    ordered.push(mock);
  } else if (mode === 'auto' || mode === '') {
    for (const name of AUTO_PRIORITY) {
      const provider = buildRealProvider(name, env, options);
      if (provider) ordered.push(provider);
    }
    ordered.push(mock);
  } else if (mode === 'dashscope' || mode === 'gemini' || mode === 'openai') {
    const primary = buildRealProvider(mode, env, options);
    if (!primary) {
      throw new Error(`${requiredEnvKey(mode)} is required when AI_PROVIDER=${mode}`);
    }
    ordered.push(primary);
    for (const name of AUTO_PRIORITY) {
      if (name === mode) continue;
      const fallback = buildRealProvider(name, env, options);
      if (fallback) ordered.push(fallback);
    }
    ordered.push(mock);
  } else {
    throw new Error(
      `Unsupported AI_PROVIDER "${mode}"; expected one of: auto, mock, dashscope, gemini, openai`,
    );
  }

  const primary = ordered[0];

  return {
    name: primary.name,
    primary,
    providers: Object.freeze([...ordered]),
    getFallbackChain: () => [...ordered],
    analyzePhoto: (photoBuffer, hints) => primary.analyzePhoto(photoBuffer, hints),
    analyzeInput: (input) =>
      primary.analyzeInput
        ? primary.analyzeInput(input)
        : input.photoBuffer
          ? primary.analyzePhoto(input.photoBuffer, {
              ...input.hints,
              ...(input.prompt ? { userPrompt: input.prompt } : {}),
            })
          : mock.analyzeInput!(input),
    generateSurfaceWrap: (plan, photoBuffer) => primary.generateSurfaceWrap(plan, photoBuffer),
    generateStickerSheet: (plan, photoBuffer) => primary.generateStickerSheet(plan, photoBuffer),
    generateTopperTexture: (plan, photoBuffer) =>
      primary.generateTopperTexture
        ? primary.generateTopperTexture(plan, photoBuffer)
        : mock.generateTopperTexture!(plan, photoBuffer),
    renderPhotoPreview: (request) =>
      primary.renderPhotoPreview
        ? primary.renderPhotoPreview(request)
        : mock.renderPhotoPreview!(request),
  };
}
