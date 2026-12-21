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
import { DEFAULT_API_TIMEOUT_MS, createTimeoutSignal } from './http';

export interface GeminiProviderOptions {
  apiKey: string;
  vlmModel?: string;
  imageModel?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function extractInlineImage(json: unknown): { imageBuffer: Buffer; mimeType: string } {
  if (isRecord(json) && Array.isArray(json.candidates)) {
    const first = json.candidates[0];
    if (isRecord(first) && isRecord(first.content) && Array.isArray(first.content.parts)) {
      for (const part of first.content.parts) {
        if (!isRecord(part)) continue;
        const inline = isRecord(part.inlineData)
          ? part.inlineData
          : isRecord(part.inline_data)
            ? part.inline_data
            : null;
        if (inline && typeof inline.data === 'string' && inline.data.length > 0) {
          const mimeType =
            typeof inline.mimeType === 'string'
              ? inline.mimeType
              : typeof inline.mime_type === 'string'
                ? inline.mime_type
                : 'image/png';
          return { imageBuffer: Buffer.from(inline.data, 'base64'), mimeType };
        }
      }
    }
  }
  throw new Error('Gemini image response did not contain inline image data');
}

export function createGeminiProvider(options: GeminiProviderOptions): AiProvider {
  const {
    apiKey,
    vlmModel = 'gemini-2.5-flash',
    imageModel = 'gemini-2.5-flash-image',
    fetchImpl = fetch,
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
  } = options;

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is required for gemini provider');
  }

  async function callGemini(model: string, body: Record<string, unknown>): Promise<unknown> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: createTimeoutSignal(timeoutMs),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Gemini API ${model} HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    return res.json();
  }

  async function analyzeParts(
    parts: Array<Record<string, unknown>>,
    hints: AiHints = {},
  ): Promise<AiScenePlan> {
    const json = (await callGemini(vlmModel, {
      contents: [{ parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
    })) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text =
      json.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text ?? '{}';
    return safeParseScenePlanJson(text, hints);
  }

  return {
    name: 'gemini',

    async analyzePhoto(photoBuffer: Buffer, hints: AiHints = {}): Promise<AiScenePlan> {
      return analyzeParts(
        [
          { text: buildVlmPrompt(hints, hints.userPrompt) },
          { inlineData: { mimeType: 'image/jpeg', data: photoBuffer.toString('base64') } },
        ],
        hints,
      );
    },

    async analyzeInput(input: {
      photoBuffer?: Buffer;
      prompt?: string;
      hints?: AiHints;
    }): Promise<AiScenePlan> {
      const parts: Array<Record<string, unknown>> = [
        { text: buildVlmPrompt(input.hints, input.prompt) },
      ];
      if (input.photoBuffer && input.photoBuffer.length > 0) {
        parts.push({
          inlineData: { mimeType: 'image/jpeg', data: input.photoBuffer.toString('base64') },
        });
      }
      return analyzeParts(parts, input.hints);
    },

    async generateSurfaceWrap(plan: AiScenePlan, photoBuffer?: Buffer): Promise<Buffer> {
      const parts: Array<Record<string, unknown>> = [{ text: buildWrapPrompt(plan) }];
      if (photoBuffer && photoBuffer.length > 0) {
        parts.push({
          inlineData: { mimeType: 'image/jpeg', data: photoBuffer.toString('base64') },
        });
      }
      const json = await callGemini(imageModel, {
        contents: [{ parts }],
        generationConfig: { responseModalities: ['IMAGE'] },
      });
      return extractInlineImage(json).imageBuffer;
    },

    async generateStickerSheet(plan: AiScenePlan): Promise<Buffer> {
      const json = await callGemini(imageModel, {
        contents: [{ parts: [{ text: buildStickerSheetPrompt(plan) }] }],
        generationConfig: { responseModalities: ['IMAGE'] },
      });
      return extractInlineImage(json).imageBuffer;
    },

    async generateTopperTexture(plan: AiScenePlan): Promise<Buffer> {
      const json = await callGemini(imageModel, {
        contents: [{ parts: [{ text: buildTopperPrompt(plan) }] }],
        generationConfig: { responseModalities: ['IMAGE'] },
      });
      return extractInlineImage(json).imageBuffer;
    },

    async renderPhotoPreview(request: PhotoRenderRequest): Promise<PhotoRenderResult> {
      const prompt = appendNegativePrompt(
        buildPhotoRenderPrompt(request.spec, request.promptPack, request.prompt),
        request.negativePrompt,
      );
      const json = await callGemini(imageModel, {
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: request.mimeType ?? 'image/png',
                  data: request.imageBuffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: { responseModalities: ['IMAGE'] },
      });
      return extractInlineImage(json);
    },
  };
}
