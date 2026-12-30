import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { arboxService } from './server/arboxService.ts';
import {
  startAlertBackgroundSchedulers,
  stopAlertBackgroundSchedulers,
} from './server/alertService.ts';
import { DATA_DIR, isWhatsAppAutoStartEnabled, PORT } from './server/config.ts';
import { closeDatabaseSafely, logActivity } from './server/db.ts';
import { apiRouter } from './server/routes.ts';
import { whatsappManager } from './server/whatsappService.ts';

const CLEAN_SHUTDOWN_MARKER = path.join(DATA_DIR, '.clean_shutdown');

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with iframe preview embedding (do NOT set X-Frame-Options)
  app.use((req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const validId =
      typeof incomingId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    (req as express.Request & { requestId?: string }).requestId = validId;
    res.setHeader('X-Request-Id', validId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(
    express.json({
      limit: '64kb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  app.use('/api', apiRouter);

  // Clean JSON error handler for malformed JSON bodies or unexpected /api errors (no stack leaks)
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const errObj = err as { status?: number; statusCode?: number; type?: string; message?: string };
      const isMalformedJson =
        err instanceof SyntaxError &&
        (errObj.status === 400 || errObj.statusCode === 400 || errObj.type === 'entity.parse.failed');
      if (isMalformedJson) {
        res.status(400).json({ error: 'מבנה ה-JSON בבקשה אינו תקין.' });
        return;
      }
      if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
        res.status(413).json({ error: 'גודל הבקשה חורג מהמותר.' });
        return;
      }
      if (req.path.startsWith('/api')) {
        const reqId = (req as express.Request & { requestId?: string }).requestId ?? 'n/a';
        console.error(
          `[SERVER] API error [reqId=${reqId}] on ${req.method} ${req.path}:`,
          err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)
        );
        res.status(500).json({ error: 'אירעה שגיאה פנימית בשרת. נסו שוב מאוחר יותר.', requestId: reqId });
        return;
      }
      next(err);
    }
  );

  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const hadCleanShutdown = fs.existsSync(CLEAN_SHUTDOWN_MARKER);
  try {
    if (hadCleanShutdown) fs.unlinkSync(CLEAN_SHUTDOWN_MARKER);
  } catch {
    // Ignore
  }

  const autoStartWa = isWhatsAppAutoStartEnabled();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[SERVER] ${new Date().toISOString()} | listening on http://0.0.0.0:${PORT} | env=${isProduction ? 'production' : 'development'} | waAutoStart=${autoStartWa}`
    );
    if (!hadCleanShutdown) {
      logActivity({
        category: 'whatsapp',
        level: 'warning',
        title: 'השרת אותחל מחדש (לא זוהה כיבוי מסודר מהרצה קודמת)',
        details: autoStartWa
          ? 'בודק סשן WhatsApp שמור והודעות שלא הושלמו.'
          : 'WHATSAPP_AUTO_START כבוי — לא ייפתח חיבור WhatsApp אוטומטית.',
      });
    }
    if (autoStartWa) {
      void whatsappManager.restoreIfPaired().then(() => {
        if (!hadCleanShutdown) {
          void whatsappManager.dispatchOperationalAlert(
            'server_restarted',
            'השרת אותחל מחדש',
            'המערכת חזרה לפעול לאחר אתחול לא מתוכנן או הפעלה מחדש.'
          );
        }
      });
    } else {
      console.log(
        '[SERVER] WHATSAPP_AUTO_START is disabled — skipping automatic WhatsApp session restore (safe dev/standby mode).'
      );
      if (!hadCleanShutdown) {
        void whatsappManager.dispatchOperationalAlert(
          'server_restarted',
          'השרת אותחל מחדש',
          'השרת חזר לפעול לאחר אתחול לא מתוכנן (WHATSAPP_AUTO_START כבוי בסביבה זו).'
        );
      }
    }
    arboxService.startPolling();
    startAlertBackgroundSchedulers();
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SERVER] ${new Date().toISOString()} | Received ${signal}, shutting down cleanly...`);
    try {
      fs.writeFileSync(CLEAN_SHUTDOWN_MARKER, new Date().toISOString(), 'utf8');
    } catch {
      // Ignore
    }
    arboxService.stopPolling();
    stopAlertBackgroundSchedulers();
    try {
      await whatsappManager.shutdown();
    } catch (err) {
      console.error('[SERVER] Error during WhatsApp shutdown:', err instanceof Error ? err.message : String(err));
    }
    server.close(() => {
      closeDatabaseSafely();
      process.exit(0);
    });
    setTimeout(() => {
      closeDatabaseSafely();
      process.exit(0);
    }, 5000).unref?.();
  };

  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    const msg = (reason instanceof Error ? reason.message : String(reason ?? 'unknown')).slice(0, 300);
    console.error(`[SERVER] ${new Date().toISOString()} | unhandledRejection: ${msg}`);
    try {
      logActivity({
        category: 'error',
        level: 'error',
        title: 'שגיאת Promise שלא טופלה בשרת (unhandledRejection)',
        details: msg,
      });
    } catch {
      // Ignore logging errors
    }
  });
  process.on('uncaughtException', (err) => {
    const msg = err.message.slice(0, 300);
    console.error(`[SERVER] ${new Date().toISOString()} | uncaughtException: ${msg}`);
    try {
      logActivity({
        category: 'error',
        level: 'error',
        title: 'חריגת ריצה לא צפויה בשרת (uncaughtException)',
        details: msg,
      });
      void whatsappManager.dispatchOperationalAlert(
        'server_uncaught_exception',
        'שגיאה קריטית בשרת (uncaughtException)',
        msg
      );
    } catch {
      // Ignore logging errors
    }
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
