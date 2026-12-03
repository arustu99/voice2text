import express from 'express';
import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/x-m4a',
  'audio/m4a',
  'audio/flac',
  'audio/3gpp',
  'audio/amr',
]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeAudioMimeType(rawMime: string): string | null {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (ALLOWED_AUDIO_MIME_TYPES.has(base)) {
    return base === 'audio/m4a' ? 'audio/mp4' : base;
  }
  return null;
}

function extractSafeErrorMessage(err: unknown): { status: number; message: string } {
  let msg = err instanceof Error ? err.message : 'Unexpected server error';
  try {
    const parsed = JSON.parse(msg) as { error?: { code?: number; message?: string } };
    if (parsed?.error?.message) {
      msg = parsed.error.message;
    }
  } catch {
    // non-JSON message
  }

  if (msg === 'MISSING_API_KEY') {
    return {
      status: 503,
      message: 'GEMINI_API_KEY is not configured in Settings > Secrets. You can still use live on-device dictation.',
    };
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Gemini API key permission error. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Rate limit reached. Please wait a moment and try again.',
    };
  }
  if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.toLowerCase().includes('high demand')) {
    return {
      status: 503,
      message: 'The AI service is momentarily busy. Please try again in a few seconds.',
    };
  }
  if (msg.includes('404') || msg.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: msg,
    };
  }
  return {
    status: 500,
    message: msg,
  };
}

async function callWithRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.toLowerCase().includes('high demand') ||
        msg.includes('429');
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function describeLanguageInstruction(language?: string): {
  transcribeInstruction: string;
  formatInstruction: string;
} {
  const code = (language || '').trim().toLowerCase();
  if (code.startsWith('ur')) {
    return {
      transcribeInstruction:
        'Transcribe the spoken audio strictly in Urdu (اردو) using standard Urdu Perso-Arabic script (نستعلیق/عربی رسم الخط). Never translate into English and never write Roman Urdu. Use proper Urdu punctuation (۔ ، ؟).',
      formatInstruction:
        'Keep the entire output strictly in Urdu (اردو) Perso-Arabic script. Never translate Urdu into English or Roman transliteration. Use clean Urdu punctuation (۔ ، ؟) and natural paragraph breaks.',
    };
  }
  if (code.startsWith('ar')) {
    return {
      transcribeInstruction:
        'Transcribe the spoken audio strictly in Arabic (العربية) using standard Arabic script. Do NOT translate into English. Include natural Arabic punctuation.',
      formatInstruction:
        'Keep the entire output strictly in Arabic (العربية) script. Never translate into English.',
    };
  }
  if (code.startsWith('hi')) {
    return {
      transcribeInstruction:
        'Transcribe the spoken audio strictly in Hindi (हिन्दी) using Devanagari script. Do NOT translate into English or Hinglish. Include natural punctuation.',
      formatInstruction:
        'Keep the entire output strictly in Hindi (हिन्दी) Devanagari script. Never translate into English.',
    };
  }
  if (code.startsWith('es')) {
    return {
      transcribeInstruction:
        'Transcribe the spoken audio strictly in Spanish (Español) with natural punctuation and sentence boundaries. Do NOT translate.',
      formatInstruction:
        'Keep the entire output strictly in Spanish (Español). Never translate into English.',
    };
  }
  if (code.startsWith('fr')) {
    return {
      transcribeInstruction:
        'Transcribe the spoken audio strictly in French (Français) with natural punctuation and sentence boundaries. Do NOT translate.',
      formatInstruction:
        'Keep the entire output strictly in French (Français). Never translate into English.',
    };
  }
  if (code.startsWith('en')) {
    return {
      transcribeInstruction:
        'Transcribe the spoken audio in English with natural punctuation and sentence boundaries.',
      formatInstruction:
        'Write cleanly in English matching the dictated voice.',
    };
  }
  return {
    transcribeInstruction:
      'Transcribe the spoken audio accurately in the exact language and native script spoken (such as English, Urdu اردو, Arabic, Hindi, etc.), without translating it into another language. Include natural punctuation and sentence boundaries.',
    formatInstruction:
      'Preserve the exact language and native script of the dictated speech (for example, keep Urdu in Urdu script, Arabic in Arabic script, English in English). Never translate into another language.',
  };
}

async function formatIntoBookProse(
  ai: GoogleGenAI,
  rawText: string,
  options: {
    style?: string;
    language?: string;
    bookTitle?: string;
    chapterTitle?: string;
    previousContext?: string;
  }
): Promise<string> {
  const trimmed = rawText.trim();
  if (!trimmed) return '';

  const styleGuide =
    options.style === 'memoir'
      ? 'Preserve the intimate first-person memoir voice, warm cadence, and natural reflection.'
      : options.style === 'clean'
        ? 'Lightly clean punctuation, capitalization, and paragraph breaks while keeping nearly word-for-word fidelity.'
        : 'Format as polished literary book prose: remove verbal filler, add natural paragraph breaks, proper dialogue quotation marks, and clear punctuation while faithfully preserving every idea, detail, and the author’s voice.';

  const { formatInstruction } = describeLanguageInstruction(options.language);

  const contextSnippet = options.previousContext
    ? `\nRecent ending of the chapter for continuity (do NOT repeat this text, only match tone and flow):\n"""${options.previousContext.slice(-400)}"""\n`
    : '';

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `Book Title: ${options.bookTitle || 'Untitled Book'}\nChapter: ${options.chapterTitle || 'Chapter 1'}${contextSnippet}\nDictated speech to format:\n"""${trimmed}"""`,
          },
        ],
      },
    ],
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      systemInstruction: `You are an expert book editor converting an author's voice dictation into clean manuscript prose. ${styleGuide} ${formatInstruction} Output ONLY the formatted book paragraphs ready to insert into the chapter—no preamble, no commentary, no markdown headings, and no extra fabricated events.`,
    },
  });

  return (response.text ?? trimmed).trim();
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType, mode, language, bookTitle, chapterTitle, previousContext } = req.body ?? {};

      if (typeof audioBase64 !== 'string' || audioBase64.length === 0) {
        return res.status(400).json({ error: 'Audio recording data is required.' });
      }
      if (typeof mimeType !== 'string') {
        return res.status(400).json({ error: 'Audio MIME type is required.' });
      }

      const safeMime = normalizeAudioMimeType(mimeType);
      if (!safeMime) {
        return res.status(400).json({ error: `Unsupported audio format: ${mimeType}` });
      }

      const ai = getGeminiClient();
      const safeLanguage = typeof language === 'string' ? language : undefined;
      const { transcribeInstruction } = describeLanguageInstruction(safeLanguage);

      const transcribeResponse = await callWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: safeMime,
                  data: audioBase64,
                },
              },
              {
                text: transcribeInstruction,
              },
            ],
          },
        })
      );

      const rawTranscript = (transcribeResponse.text ?? '').trim();
      if (!rawTranscript) {
        return res.json({ rawTranscript: '', formattedText: '' });
      }

      if (mode === 'verbatim') {
        return res.json({ rawTranscript, formattedText: rawTranscript });
      }

      let formattedText = rawTranscript;
      try {
        formattedText = await callWithRetry(() =>
          formatIntoBookProse(ai, rawTranscript, {
            style: typeof mode === 'string' ? mode : 'book',
            language: safeLanguage,
            bookTitle: typeof bookTitle === 'string' ? bookTitle : undefined,
            chapterTitle: typeof chapterTitle === 'string' ? chapterTitle : undefined,
            previousContext: typeof previousContext === 'string' ? previousContext : undefined,
          })
        );
      } catch {
        formattedText = rawTranscript;
      }

      return res.json({ rawTranscript, formattedText });
    } catch (err) {
      const { status, message } = extractSafeErrorMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/format-prose', async (req, res) => {
    try {
      const { rawText, style, language, bookTitle, chapterTitle, previousContext } = req.body ?? {};
      if (typeof rawText !== 'string' || !rawText.trim()) {
        return res.status(400).json({ error: 'Text content is required.' });
      }
      if (rawText.length > 60000) {
        return res.status(400).json({ error: 'Selection is too long to format in a single pass.' });
      }

      const ai = getGeminiClient();
      const formattedText = await callWithRetry(() =>
        formatIntoBookProse(ai, rawText, {
          style: typeof style === 'string' ? style : 'book',
          language: typeof language === 'string' ? language : undefined,
          bookTitle: typeof bookTitle === 'string' ? bookTitle : undefined,
          chapterTitle: typeof chapterTitle === 'string' ? chapterTitle : undefined,
          previousContext: typeof previousContext === 'string' ? previousContext : undefined,
        })
      );

      return res.json({ formattedText });
    } catch (err) {
      const { status, message } = extractSafeErrorMessage(err);
      return res.status(status).json({ error: message });
    }
  });

  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const devAssetLinks = path.resolve(__dirname, 'public', '.well-known', 'assetlinks.json');
    const distAssetLinks = path.resolve(__dirname, 'dist', '.well-known', 'assetlinks.json');
    const targetPath = fs.existsSync(distAssetLinks) ? distAssetLinks : devAssetLinks;
    if (!fs.existsSync(targetPath)) {
      return res.status(404).json({ error: 'assetlinks.json not found' });
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.sendFile(targetPath);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { dotfiles: 'allow' }));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Voice2Text server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
