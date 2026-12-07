import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serverConfig } from './src/config';
import { createApiRouter } from './src/routes';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const clientRoot = path.resolve(projectRoot, 'client');
const clientDistDir = path.resolve(clientRoot, 'dist');

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Disabled frameguard & CSP so AI Studio preview iframe and blob media URLs work seamlessly
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    '/api',
    (req: Request, res: Response, next: NextFunction) => {
      const origin = req.headers.origin;
      const reqHost = req.get('host');
      const isSameHost =
        Boolean(origin && reqHost) &&
        (origin === `http://${reqHost}` || origin === `https://${reqHost}`);

      cors({
        origin: (orig, callback) => {
          if (
            !orig ||
            isSameHost ||
            serverConfig.corsOrigins.includes('*') ||
            serverConfig.corsOrigins.includes(orig) ||
            orig.endsWith('.run.app') ||
            orig.endsWith('.onrender.com') ||
            orig.endsWith('.railway.app')
          ) {
            callback(null, true);
            return;
          }
          callback(null, false);
        },
        credentials: false,
      })(req, res, next);
    },
    express.json({ limit: '1mb' }),
    createApiRouter()
  );

  if (serverConfig.nodeEnv === 'production') {
    if (fs.existsSync(clientDistDir)) {
      app.use(
        express.static(clientDistDir, {
          setHeaders(res, filePath) {
            if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.json')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('/{*splat}', (_req: Request, res: Response) => {
        res.sendFile(path.join(clientDistDir, 'index.html'));
      });
    }
  } else if (!serverConfig.separateVite) {
    const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(clientRoot, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: enableHmr,
        ws: enableHmr ? undefined : false,
      },
      plugins: enableHmr
        ? []
        : [
            {
              name: 'disable-vite-client-ws',
              transform(code: string, id: string) {
                if (id.includes('vite/dist/client/client.mjs')) {
                  return {
                    code: code.replace(
                      'transport.connect(createHMRHandler(handleMessage));',
                      '/* hmr disabled */'
                    ),
                    map: null,
                  };
                }
                return null;
              },
            },
          ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Express Unhandled Error]:', err);
    if (!res.headersSent) {
      res.status(500).json({
        error: 'حدث خطأ غير متوقع في الخادم. يرجى المحاولة لاحقاً.',
      });
    }
  });

  app.listen(serverConfig.port, '0.0.0.0', () => {
    console.log(
      `[Sada Studio] Server running on http://0.0.0.0:${serverConfig.port} (mode=${serverConfig.nodeEnv}, rubberband=${serverConfig.supportsRubberband})`
    );
  });
}

void startServer();
