import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { GEMINI_MODEL, getGeminiClient, withExponentialBackoff } from './geminiClient.ts';
import { detectImageMime, resolveConfinedPath } from '../security.ts';
import { ITEM_CATEGORIES } from '../../src/shared/types.ts';
import type { ImageAnalysisResult, ReportType } from '../../src/shared/types.ts';

const ImageAnalysisOutputSchema = z.object({
  objectType: z.string().min(1).max(80),
  brand: z.string().max(80),
  primaryColor: z.string().min(1).max(40),
  secondaryColor: z.string().max(40),
  material: z.string().max(60),
  shape: z.string().max(60),
  suggestedCategory: z.enum(ITEM_CATEGORIES),
  suggestedTitle: z.string().min(2).max(120),
  suggestedPublicDescription: z.string().min(10).max(1200),
  suggestedPrivatePrompt: z.string().max(400),
  tags: z.array(z.string().max(40)).max(8),
  confidence: z.number().min(0).max(100),
});

export interface InlineImageInput {
  mimeType: string;
  data: string; // base64 without data: prefix
}

export function loadLocalImageAsInlinePart(imageUrl: string, uploadsDir: string): InlineImageInput | null {
  try {
    if (imageUrl.startsWith('/api/uploads/')) {
      const fileName = imageUrl.slice('/api/uploads/'.length);
      if (!/^[a-f0-9-]+\.(jpg|png|webp)$/i.test(fileName)) return null;
      const fullPath = resolveConfinedPath(uploadsDir, fileName);
      if (!fullPath || !fs.existsSync(fullPath)) return null;
      const buf = fs.readFileSync(fullPath);
      const detected = detectImageMime(buf);
      if (!detected) return null;
      return { mimeType: detected.mime, data: buf.toString('base64') };
    }
    if (imageUrl.startsWith('/src/assets/images/')) {
      const fileName = imageUrl.slice('/src/assets/images/'.length);
      if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(fileName)) return null;
      const assetsDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
      const fullPath = resolveConfinedPath(assetsDir, fileName);
      if (!fullPath || !fs.existsSync(fullPath)) return null;
      const buf = fs.readFileSync(fullPath);
      const detected = detectImageMime(buf);
      if (!detected) return null;
      return { mimeType: detected.mime, data: buf.toString('base64') };
    }
  } catch {
    return null;
  }
  return null;
}

export async function runImageIntelligenceAgent(params: {
  reportType: ReportType;
  title?: string;
  description?: string;
  category?: string;
  inlineImages?: InlineImageInput[];
  imageUrls?: string[];
  uploadsDir: string;
}): Promise<ImageAnalysisResult> {
  const ai = getGeminiClient();

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  // Attach up to 2 images to keep token usage lean and fast
  const attached: InlineImageInput[] = [];
  if (params.inlineImages?.length) {
    for (const img of params.inlineImages.slice(0, 2)) {
      if (['image/jpeg', 'image/png', 'image/webp'].includes(img.mimeType) && img.data.length < 6_000_000) {
        attached.push(img);
      }
    }
  }
  if (attached.length < 2 && params.imageUrls?.length) {
    for (const url of params.imageUrls) {
      if (attached.length >= 2) break;
      const loaded = loadLocalImageAsInlinePart(url, params.uploadsDir);
      if (loaded) attached.push(loaded);
    }
  }

  for (const img of attached) {
    parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
  }

  const safetyRule =
    params.reportType === 'found'
      ? 'CRITICAL PRIVACY RULE: This is a FOUND item report. The suggestedPublicDescription MUST stay high-level and MUST NOT expose sensitive unique marks, serial numbers, ID numbers, names, lock-screen images, or exact inside contents that would let an impostor falsely claim the item. Instead, note what private details the finder should record separately in suggestedPrivatePrompt.'
      : 'This is a LOST item report. Craft a clear, accurate public description that aids visual recognition without exposing full ID numbers, passwords, or full serial numbers.';

  parts.push({
    text: `You are the Image Intelligence Agent for findr., a campus Lost & Found platform.
Analyse the provided ${attached.length > 0 ? `${attached.length} item photograph(s) and ` : ''}user draft notes and extract structured visual/physical attributes.

Draft report type: ${params.reportType.toUpperCase()}
User draft title: ${params.title?.trim() || '(not provided)'}
User draft category: ${params.category?.trim() || '(not provided)'}
User draft description: ${params.description?.trim() || '(not provided)'}

${safetyRule}

Valid categories (pick exactly one): ${ITEM_CATEGORIES.join(', ')}.
If a brand cannot be reliably seen or inferred, return "Unbranded / Unknown".
Keep suggestedPublicDescription to 2-3 clear, natural sentences (no bullet clutter, no marketing fluff).
Keep tags concise (3-7 single words or short phrases).
Return calibrated confidence (0-100) reflecting how clearly the item attributes can be determined.`,
  });

  const response = await withExponentialBackoff(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            objectType: { type: Type.STRING },
            brand: { type: Type.STRING },
            primaryColor: { type: Type.STRING },
            secondaryColor: { type: Type.STRING },
            material: { type: Type.STRING },
            shape: { type: Type.STRING },
            suggestedCategory: { type: Type.STRING, enum: [...ITEM_CATEGORIES] },
            suggestedTitle: { type: Type.STRING },
            suggestedPublicDescription: { type: Type.STRING },
            suggestedPrivatePrompt: { type: Type.STRING },
            tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            confidence: { type: Type.NUMBER },
          },
          required: [
            'objectType',
            'brand',
            'primaryColor',
            'secondaryColor',
            'material',
            'shape',
            'suggestedCategory',
            'suggestedTitle',
            'suggestedPublicDescription',
            'suggestedPrivatePrompt',
            'tags',
            'confidence',
          ],
        },
      },
    }),
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty image analysis response.');
  }

  const parsed = JSON.parse(rawText);
  return ImageAnalysisOutputSchema.parse({
    ...parsed,
    confidence: Math.round(Math.max(0, Math.min(100, Number(parsed.confidence) || 60))),
    tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 8) : [],
  });
}
