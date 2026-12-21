import {
  appendNegativePrompt,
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

export interface OpenAiProviderOptions {
  apiKey: string;
  baseUrl?: string;
  vlmModel?: string;
  imageModel?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  downloadTimeoutMs?: number;
  allowInsecureHttp?: boolean;
}

export function createOpenAiProvider(options: OpenAiProviderOptions): AiProvider {
  const {
    apiKey,
    baseUrl = 'https://api.openai.com/v1',
    vlmModel = 'gpt-4o-mini',
    imageModel = 'gpt-image-1',
    fetchImpl = fetch,
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
    downloadTimeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
    allowInsecureHttp = false,
  } = options;

  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is required for openai provider');
  }

  const root = baseUrl.replace(/\/$/, '');

  async function extractImageBuffer(json: unknown): Promise<Buffer> {
    if (isRecord(json) && Array.isArray(json.data) && json.data.length > 0) {
      const first = json.data[0];
      if (isRecord(first)) {
        if (typeof first.b64_json === 'string' && first.b64_json.length > 0) {
          return Buffer.from(first.b64_json, 'base64');
        }
        if (typeof first.url === 'string' && first.url.trim().length > 0) {
          const safeUrl = assertAllowedImageUrl(first.url.trim(), 'OpenAI', allowInsecureHttp);
          const dl = await fetchImpl(safeUrl, {
            signal: createTimeoutSignal(downloadTimeoutMs),
          });
          if (!dl.ok) throw new Error(`OpenAI image download HTTP ${dl.status}`);
          return Buffer.from(await dl.arrayBuffer());
        }
      }
    }
    throw new Error('OpenAI image response did not contain b64_json or url');
  }

  async function generateImage(prompt: string, size: string): Promise<Buffer> {
    const res = await fetchImpl(`${root}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model: imageModel, prompt, size, n: 1 }),
      signal: createTimeoutSignal(timeoutMs),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`OpenAI ${imageModel} HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    return extractImageBuffer(await res.json());
  }

  async function analyzeContent(
    content: Array<Record<string, unknown>>,
    hints: AiHints = {},
  ): Promise<AiScenePlan> {
    const res = await fetchImpl(`${root}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: vlmModel,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        messages: [{ role: 'user', content }],
      }),
      signal: createTimeoutSignal(timeoutMs),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`OpenAI ${vlmModel} HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = json.choices?.[0]?.message?.content ?? '{}';
    return safeParseScenePlanJson(rawText, hints);
  }

  return {
    name: 'openai',

    async analyzePhoto(photoBuffer: Buffer, hints: AiHints = {}): Promise<AiScenePlan> {
      return analyzeContent(
        [
          { type: 'text', text: buildVlmPrompt(hints, hints.userPrompt) },
          {
            type: 'image_url',
            image_url: { url: `data:image/jpeg;base64,${photoBuffer.toString('base64')}` },
          },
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

    async generateSurfaceWrap(plan: AiScenePlan): Promise<Buffer> {
      return generateImage(buildWrapPrompt(plan), '1536x1024');
    },

    async generateStickerSheet(plan: AiScenePlan): Promise<Buffer> {
      return generateImage(buildStickerSheetPrompt(plan), '1024x1024');
    },

    async generateTopperTexture(plan: AiScenePlan): Promise<Buffer> {
      return generateImage(buildTopperPrompt(plan), '1024x1024');
    },

    async renderPhotoPreview(request: PhotoRenderRequest): Promise<PhotoRenderResult> {
      const mime = request.mimeType ?? 'image/png';
      const prompt = appendNegativePrompt(
        buildPhotoRenderPrompt(request.spec, request.promptPack, request.prompt),
        request.negativePrompt,
      );
      const form = new FormData();
      form.append('model', imageModel);
      form.append('prompt', prompt);
      form.append('size', request.size ?? '1024x1024');
      form.append('image', new Blob([new Uint8Array(request.imageBuffer)], { type: mime }), 'scene.png');

      const res = await fetchImpl(`${root}/images/edits`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: createTimeoutSignal(timeoutMs),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`OpenAI ${imageModel} edit HTTP ${res.status}: ${txt.slice(0, 200)}`);
      }
      const imageBuffer = await extractImageBuffer(await res.json());
      return { imageBuffer, mimeType: 'image/png' };
    },
  };
}
