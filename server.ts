import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';

const PORT = 3000;
const BIOMETRICS_DIR = path.resolve(process.cwd(), 'data', 'biometrics');
const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BASE64_LEN = 4_500_000; // ~3.3 MB binary

fs.mkdirSync(BIOMETRICS_DIR, { recursive: true });

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrl(input: string): { mimeType: string; data: string } | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_IMAGE_BASE64_LEN) {
    return null;
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(input.trim());
  if (!match) return null;
  const mimeType = match[1];
  const data = match[2].replace(/\s+/g, '');
  if (!ALLOWED_IMAGE_MIME.has(mimeType) || data.length < 32) {
    return null;
  }
  return { mimeType, data };
}

function loadLocalAssetAsInlineData(assetUrl: string): { mimeType: string; data: string } | null {
  if (typeof assetUrl !== 'string') return null;

  // Support generated local images under /src/assets/images/...
  if (assetUrl.startsWith('/src/assets/images/')) {
    const filename = path.basename(assetUrl);
    if (!/^[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp)$/.test(filename)) return null;
    const baseDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
    const resolved = path.resolve(baseDir, filename);
    if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) return null;
    const ext = path.extname(filename).toLowerCase();
    const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return { mimeType, data: fs.readFileSync(resolved).toString('base64') };
  }

  // Support enrolled employee photos stored via /api/biometrics/photo/<file>
  if (assetUrl.startsWith('/api/biometrics/photo/')) {
    const filename = path.basename(assetUrl);
    if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(filename)) return null;
    const resolved = path.resolve(BIOMETRICS_DIR, filename);
    if (!resolved.startsWith(BIOMETRICS_DIR + path.sep) || !fs.existsSync(resolved)) return null;
    const ext = path.extname(filename).toLowerCase();
    const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return { mimeType, data: fs.readFileSync(resolved).toString('base64') };
  }

  return null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, geminiConfigured: Boolean(createGeminiClient()) });
  });

  // Store an employee's enrolled biometric reference photo safely on disk (avoids storing base64 in Firestore)
  app.post('/api/biometrics/enroll', (req, res) => {
    try {
      const { imageDataUrl, employeeId } = req.body ?? {};
      if (typeof employeeId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(employeeId)) {
        res.status(400).json({ error: 'Invalid employee ID.' });
        return;
      }
      const parsed = parseDataUrl(imageDataUrl);
      if (!parsed) {
        res.status(400).json({ error: 'Provide a valid JPEG, PNG, or WebP selfie under 3MB.' });
        return;
      }

      const ext = parsed.mimeType === 'image/png' ? 'png' : parsed.mimeType === 'image/webp' ? 'webp' : 'jpg';
      const token = crypto.randomBytes(6).toString('hex');
      const filename = `${employeeId}_${token}.${ext}`;
      const targetPath = path.resolve(BIOMETRICS_DIR, filename);

      if (!targetPath.startsWith(BIOMETRICS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid storage path.' });
        return;
      }

      fs.writeFileSync(targetPath, Buffer.from(parsed.data, 'base64'));
      res.json({ photoUrl: `/api/biometrics/photo/${filename}` });
    } catch (error) {
      console.error('Biometric enroll error:', error);
      res.status(500).json({ error: 'Unable to save biometric enrollment photo.' });
    }
  });

  // Serve enrolled employee reference photos with strict path confinement
  app.get('/api/biometrics/photo/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(filename)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const resolved = path.resolve(BIOMETRICS_DIR, filename);
    if (!resolved.startsWith(BIOMETRICS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Photo not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // Server-side Gemini facial biometric verification for clock-in / clock-out / enrollment
  app.post('/api/verify-face', async (req, res) => {
    try {
      const { liveImageDataUrl, referencePhotoUrl, referenceImageDataUrl, mode, employeeName } = req.body ?? {};
      const verifyMode = mode === 'enroll' ? 'enroll' : 'verify';

      const livePartData =
        parseDataUrl(liveImageDataUrl) ||
        (typeof liveImageDataUrl === 'string' ? loadLocalAssetAsInlineData(liveImageDataUrl) : null);

      if (!livePartData) {
        res.status(400).json({ error: 'A valid live selfie image is required for facial verification.' });
        return;
      }

      const refPartData =
        (typeof referenceImageDataUrl === 'string' ? parseDataUrl(referenceImageDataUrl) : null) ||
        (typeof referencePhotoUrl === 'string' ? loadLocalAssetAsInlineData(referencePhotoUrl) : null);

      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Gemini biometric verification service is not configured. Check GEMINI_API_KEY in Settings > Secrets.',
        });
        return;
      }

      const safeName = typeof employeeName === 'string' ? employeeName.slice(0, 80) : 'Employee';
      const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];

      if (verifyMode === 'verify' && refPartData) {
        parts.push({ inlineData: refPartData });
        parts.push({ inlineData: livePartData });
        parts.push({
          text:
            `Compare Image 1 (enrolled reference badge photo of ${safeName}) against Image 2 (live clock-in/out selfie). ` +
            'Determine whether a real, unobstructed human face is visible in Image 2, whether it appears to be the same person as Image 1, and whether the selfie looks live rather than a blank wall or occluded camera. ' +
            'Return calibrated confidence (0-100) and a concise single-sentence explanation.',
        });
      } else {
        parts.push({ inlineData: livePartData });
        parts.push({
          text:
            `Inspect this biometric enrollment selfie for ${safeName}. ` +
            'Confirm whether a single, clear, well-lit, unobstructed human face is visible and suitable as a facial verification reference photo. ' +
            'Return verified=true only if a clear human face is detected, confidence (0-100), and a concise single-sentence reason.',
        });
      }

      const modelsToTry = ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-2.5-flash'] as const;
      let responseText: string | null = null;
      let lastError: unknown = null;

      for (let i = 0; i < modelsToTry.length; i += 1) {
        const model = modelsToTry[i];
        try {
          const response = await ai.models.generateContent({
            model,
            contents: { parts },
            config: {
              systemInstruction:
                'You are a strict shop attendance biometric verification engine. Evaluate facial match and photo quality objectively. Never invent people if no face is present.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  verified: {
                    type: Type.BOOLEAN,
                    description: 'True if the face is verified (matches reference in verify mode, or clear face in enroll mode).',
                  },
                  faceDetected: {
                    type: Type.BOOLEAN,
                    description: 'True if a human face is clearly detected in the live selfie.',
                  },
                  confidence: {
                    type: Type.NUMBER,
                    description: 'Confidence score between 0 and 100.',
                  },
                  livenessCheck: {
                    type: Type.STRING,
                    description: 'Short label: Pass, Low Light, Occluded, or No Face.',
                  },
                  reason: {
                    type: Type.STRING,
                    description: 'Concise 1-sentence biometric check explanation.',
                  },
                },
                required: ['verified', 'faceDetected', 'confidence', 'livenessCheck', 'reason'],
              },
            },
          });
          responseText = (response.text ?? '{}').trim();
          break;
        } catch (attemptErr: unknown) {
          lastError = attemptErr;
          const errStr = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
          const isTransient =
            errStr.includes('503') ||
            errStr.includes('429') ||
            errStr.includes('UNAVAILABLE') ||
            errStr.includes('high demand') ||
            errStr.includes('RESOURCE_EXHAUSTED');
          if (!isTransient || i === modelsToTry.length - 1) {
            throw attemptErr;
          }
          await new Promise((resolve) => setTimeout(resolve, 600 * (i + 1)));
        }
      }

      if (!responseText) {
        throw lastError ?? new Error('No biometric response returned.');
      }

      const parsed = JSON.parse(responseText);
      const confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || 0)));

      res.json({
        verified: Boolean(parsed.verified) && Boolean(parsed.faceDetected),
        faceDetected: Boolean(parsed.faceDetected),
        confidence,
        livenessCheck: String(parsed.livenessCheck || 'Pass').slice(0, 40),
        reason: String(parsed.reason || 'Biometric facial scan completed.').slice(0, 200),
      });
    } catch (error: unknown) {
      console.error('Gemini face verification error:', error);
      const rawMsg = error instanceof Error ? error.message : 'Biometric verification failed.';
      let friendly = 'Biometric facial verification service is temporarily busy. Please tap Verify again.';
      if (!rawMsg.includes('503') && !rawMsg.includes('UNAVAILABLE') && !rawMsg.startsWith('{')) {
        friendly = rawMsg.slice(0, 180);
      }
      res.status(502).json({ error: friendly });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const code = result.code
          .replace('await wsTransport.connect(handlers);', 'return;')
          .replace('await wsTransport.disconnect();', 'return;')
          .replace('wsTransport.send(data);', 'return;');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(code);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ShiftGate server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ShiftGate server:', err);
  process.exit(1);
});
