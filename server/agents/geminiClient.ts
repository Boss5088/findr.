import { GoogleGenAI } from '@google/genai';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | undefined;

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable live AI analysis.',
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  if (!cachedClient || cachedKey !== key) {
    cachedKey = key;
    cachedClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export async function withExponentialBackoff<T>(
  operation: () => Promise<T>,
  maxRetries = 2,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('ECONNRESET') ||
        msg.includes('429');
      if (!isTransient || attempt === maxRetries) {
        throw error;
      }
      const delayMs = 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export function formatGeminiHttpError(error: unknown): { status: number; message: string } {
  const statusCode = (error as { statusCode?: number; status?: number })?.statusCode
    || (error as { status?: number })?.status;
  const raw = error instanceof Error ? error.message : String(error);

  if (statusCode === 503 && raw.includes('not configured')) {
    return { status: 503, message: raw };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || statusCode === 403) {
    return {
      status: 502,
      message: 'Gemini API authentication failed. Please check the API key in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || statusCode === 429) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please retry in a moment.',
    };
  }
  if (raw.includes('NOT_FOUND') || statusCode === 404) {
    return {
      status: 502,
      message: 'Configured Gemini model was unavailable. Please try again later.',
    };
  }
  return {
    status: 502,
    message: 'AI service could not complete this request right now. Please try again.',
  };
}
