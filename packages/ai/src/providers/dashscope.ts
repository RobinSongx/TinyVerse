import {
  buildPhotoRenderPrompt,
  buildStickerSheetPrompt,
  buildTopperPrompt,
  buildVlmPrompt,
  buildWrapPrompt,
  isRecord,
  safeParseScenePlanJson,
} from '../postprocess/imageSanitizer';
import type {
  AiHints,
  AiProvider,
  AiScenePlan,
  PhotoRenderRequest,
  PhotoRenderResult,
} from '../types';
import {
  DEFAULT_API_TIMEOUT_MS,
  DEFAULT_DOWNLOAD_TIMEOUT_MS,
  assertAllowedImageUrl,
  createTimeoutSignal,
} from './http';

export interface DashScopeProviderOptions {
  apiKey: string;
  baseUrl?: string;
  region?: 'cn-beijing' | 'ap-southeast-1' | (string & {});
  vlmModel?: string;
  imageModel?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  downloadTimeoutMs?: number;
  allowInsecureHttp?: boolean;
}

function resolveDashScopeHost(baseUrl?: string, region?: string): string {
  if (baseUrl && baseUrl.trim().length > 0) {
    return baseUrl.trim().replace(/\/compatible-mode\/v1\/?$/, '').replace(/\/$/, '');
  }
  return region === 'ap-southeast-1'
    ? 'https://dashscope-intl.aliyuncs.com'
    : 'https://dashscope.aliyuncs.com';
}

function extractDashScopeImageUrl(json: unknown, allowInsecureHttp: boolean): string {
  if (isRecord(json) && isRecord(json.output)) {
    const choices = Array.isArray(json.output.choices) ? json.output.choices : [];
    for (const ch of choices) {
      if (!isRecord(ch) || !isRecord(ch.message)) continue;
      const content = Array.isArray(ch.message.content) ? ch.message.content : [];
      for (const part of content) {
        if (isRecord(part) && typeof part.image === 'string' && part.image.trim().length > 0) {
          return assertAllowedImageUrl(part.image.trim(), 'DashScope', allowInsecureHttp);
        }
      }
    }
    const results = Array.isArray(json.output.results) ? json.output.results : [];
    for (const item of results) {
      if (isRecord(item) && typeof item.url === 'string' && item.url.trim().length > 0) {
        return assertAllowedImageUrl(item.url.trim(), 'DashScope', allowInsecureHttp);
      }
    }
  }
  throw new Error('DashScope image response did not contain an image URL');
}

export function createDashScopeProvider(options: DashScopeProviderOptions): AiProvider {
  const {
    apiKey,
    baseUrl,
    region = 'cn-beijing',
    vlmModel = 'qwen3.5-flash',
    imageModel = 'wan2.7-image',
    fetchImpl = fetch,
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
    downloadTimeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
    allowInsecureHttp = false,
  } = options;

  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is required for dashscope provider');
  }

  const host = resolveDashScopeHost(baseUrl, region);

  async function callImage(
    content: Array<Record<string, string>>,
    size: string,
    extraParameters: Record<string, unknown> = {},
  ): Promise<Buffer> {
    const res = await fetchImpl(`${host}/api/v1/services/aigc/multimodal-generation/generation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: imageModel,
        input: { messages: [{ role: 'user', content }] },
        parameters: { size, n: 1, prompt_extend: false, ...extraParameters },
      }),
      signal: createTimeoutSignal(timeoutMs),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`DashScope ${imageModel} HTTP ${res.status}: ${txt.slice(0, 220)}`);
    }
    const json: unknown = await res.json();
    const imgUrl = extractDashScopeImageUrl(json, allowInsecureHttp);
    const dl = await fetchImpl(imgUrl, {
      signal: createTimeoutSignal(downloadTimeoutMs),
    });
    if (!dl.ok) {
      throw new Error(`DashScope image download HTTP ${dl.status}`);
    }
    return Buffer.from(await dl.arrayBuffer());
  }

  async function analyzeContent(
    content: Array<Record<string, unknown>>,
    hints: AiHints = {},
  ): Promise<AiScenePlan> {
    const res = await fetchImpl(`${host}/compatible-mode/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: vlmModel,
        response_format: { type: 'json_object' },
        enable_thinking: false,
        temperature: 0.3,
        messages: [{ role: 'user', content }],
      }),
      signal: createTimeoutSignal(timeoutMs),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`DashScope ${vlmModel} HTTP ${res.status}: ${txt.slice(0, 220)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = json.choices?.[0]?.message?.content ?? '{}';
    return safeParseScenePlanJson(rawText, hints);
  }

  return {
    name: 'dashscope',

    async analyzePhoto(photoBuffer: Buffer, hints: AiHints = {}): Promise<AiScenePlan> {
      const dataUri = `data:image/jpeg;base64,${photoBuffer.toString('base64')}`;
      return analyzeContent(
        [
          { type: 'text', text: buildVlmPrompt(hints, hints.userPrompt) },
          { type: 'image_url', image_url: { url: dataUri } },
        ],
        hints,
      );
    },

    async analyzeInput(input: {
      photoBuffer?: Buffer;
      prompt?: string;
      hints?: AiHints;
    }): Promise<AiScenePlan> {
      const content: Array<Record<string, unknown>> = [
        { type: 'text', text: buildVlmPrompt(input.hints, input.prompt) },
      ];
      if (input.photoBuffer && input.photoBuffer.length > 0) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:image/jpeg;base64,${input.photoBuffer.toString('base64')}` },
        });
      }
      return analyzeContent(content, input.hints);
    },

    async generateSurfaceWrap(plan: AiScenePlan, photoBuffer?: Buffer): Promise<Buffer> {
      const content: Array<Record<string, string>> = [];
      if (photoBuffer && photoBuffer.length > 0) {
        content.push({ image: `data:image/jpeg;base64,${photoBuffer.toString('base64')}` });
      }
      content.push({ text: buildWrapPrompt(plan) });
      return callImage(content, '1344*768');
    },

    async generateStickerSheet(plan: AiScenePlan): Promise<Buffer> {
      return callImage([{ text: buildStickerSheetPrompt(plan) }], '1024*1024');
    },

    async generateTopperTexture(plan: AiScenePlan): Promise<Buffer> {
      return callImage([{ text: buildTopperPrompt(plan) }], '1024*1024');
    },

    async renderPhotoPreview(request: PhotoRenderRequest): Promise<PhotoRenderResult> {
      const mime = request.mimeType ?? 'image/png';
      const dataUri = `data:${mime};base64,${request.imageBuffer.toString('base64')}`;
      const prompt = buildPhotoRenderPrompt(request.spec, request.promptPack, request.prompt);
      const neg = request.negativePrompt?.trim();
      const imageBuffer = await callImage(
        [{ image: dataUri }, { text: prompt }],
        request.size ?? '1024*1024',
        neg ? { negative_prompt: neg } : {},
      );
      return { imageBuffer, mimeType: 'image/png' };
    },
  };
}
