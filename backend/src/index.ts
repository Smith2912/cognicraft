import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import passport from 'passport';
import http from 'http';
import { WebSocketServer } from 'ws';
import { config } from './config/env.js';
import { testConnection } from './config/database.js';
import { syncModels } from './models/index.js';
import authRoutes from './routes/auth.js';
import projectRoutes from './routes/projects.js';
import canvasRoutes from './routes/canvas.js';
import openclawRoutes from './routes/openclaw.js';
import workspaceRoutes from './routes/workspace.js';
import { addClient, removeClient } from './services/openclawHub.js';
import { addWorkspaceClient, broadcastWorkspaceUpdate, removeWorkspaceClient } from './services/workspaceHub.js';
import { isLocalWorkspaceEnabled, workspaceStore } from './services/workspaceStore.js';
import { isLocalSocket, verifyOpenClawToken } from './middleware/openclawAuth.js';

const isServeUiEnabled = (): boolean =>
  process.env.COGNICRAFT_SERVE_UI === 'true' || config.COGNICRAFT_SERVE_UI;

export const createApp = (): express.Express => {
  const app = express();
  const serveUi = isServeUiEnabled();

  // Security middleware
  app.use(serveUi ? helmet({ contentSecurityPolicy: false }) : helmet());

  // CORS configuration
  const allowedOrigins = new Set([
    config.FRONTEND_URL,
    `http://localhost:${config.PORT}`,
    `http://127.0.0.1:${config.PORT}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
  }));

  // Rate limiting
  const limiter = rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    max: config.RATE_LIMIT_MAX_REQUESTS,
    message: 'Too many requests from this IP, please try again later.',
    skip: (req) => req.path.startsWith('/v1/openclaw') || req.path.startsWith('/v1/workspace'),
  });

  const openclawLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 120,
    message: 'Too many OpenClaw requests, please try again later.',
  });

  const workspaceLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 300,
    message: 'Too many workspace sync requests, please try again later.',
  });

  const authLimiter = rateLimit({
    windowMs: 10 * 60 * 1000, // 10 minutes
    max: 30,
    message: 'Too many authentication attempts, please try again later.',
  });

  app.use('/api/v1/auth', authLimiter);
  app.use('/api/v1/openclaw', openclawLimiter);
  app.use('/api/v1/workspace', workspaceLimiter);
  app.use('/api', limiter);

  // Body parsing middleware
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Passport middleware
  app.use(passport.initialize());

  // Health check endpoint
  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
    });
  });

  // API routes
  app.get('/api/v1/status', (_req, res) => {
    res.json({
      message: 'CogniCraft API is running!',
      version: config.API_VERSION,
      environment: config.NODE_ENV,
    });
  });

  // Authentication routes
  app.use('/api/v1/auth', authRoutes);

  // Project and canvas routes
  app.use('/api/v1/projects', projectRoutes);
  app.use('/api/v1/projects', canvasRoutes);

  // OpenClaw command API (local integration)
  app.use('/api/v1/openclaw', openclawRoutes);

  // Local workspace JSON sync API (zero-DB shared store for T3 Code MCP)
  app.use('/api/v1/workspace', workspaceRoutes);

  // Optional single-port static UI serving (`cognicraft up`)
  if (serveUi) {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const distDir = path.resolve(
      process.env.COGNICRAFT_DIST_DIR ||
        config.COGNICRAFT_DIST_DIR ||
        path.join(currentDir, '..', '..', 'dist')
    );
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/') || req.path === '/health') {
          next();
          return;
        }
        const indexHtml = path.join(distDir, 'index.html');
        if (fs.existsSync(indexHtml)) {
          res.sendFile(indexHtml);
          return;
        }
        next();
      });
    }
  }

  // Error handling middleware
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Error:', err);
    res.status(500).json({
      error: 'Internal Server Error',
      message: config.NODE_ENV === 'development' ? err.message : 'Something went wrong!',
    });
  });

  // 404 handler
  app.use('*', (_req, res) => {
    res.status(404).json({ error: 'Not Found', message: 'Route not found' });
  });

  return app;
};

export const createServer = (app: express.Express = createApp()) => {
  const server = http.createServer(app);
  const openclawWss = new WebSocketServer({ noServer: true });
  const workspaceWss = new WebSocketServer({ noServer: true });

  openclawWss.on('connection', (socket, request) => {
    try {
      const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
      const projectId = url.searchParams.get('projectId');

      if (!projectId || !config.OPENCLAW_TOKEN) {
        socket.close(4401, 'Unauthorized');
        return;
      }

      const allowRemote = config.OPENCLAW_ALLOW_REMOTE === true;
      const remoteAddress = request.socket?.remoteAddress || null;
      if (!allowRemote && !isLocalSocket(remoteAddress)) {
        socket.close(4403, 'Forbidden');
        return;
      }

      let authenticated = false;
      const registerClient = () => {
        if (authenticated) return;
        authenticated = true;
        clearTimeout(authTimeout);
        addClient(projectId, socket);
        socket.send(JSON.stringify({ type: 'auth_ok' }));
      };

      const authTimeout = setTimeout(() => {
        if (!authenticated) {
          socket.close(4401, 'Authentication timeout');
        }
      }, 5000);

      // Allow immediate header auth for non-browser CLI clients
      const headerToken = request.headers['x-openclaw-token'];
      if (typeof headerToken === 'string' && verifyOpenClawToken(headerToken)) {
        registerClient();
      } else {
        socket.once('message', (data) => {
          try {
            const parsed = JSON.parse(data.toString());
            if (parsed?.type === 'auth' && typeof parsed.token === 'string' && verifyOpenClawToken(parsed.token)) {
              registerClient();
              return;
            }
          } catch {
            // fall through to close
          }
          clearTimeout(authTimeout);
          socket.close(4401, 'Unauthorized');
        });
      }

      socket.on('close', () => {
        clearTimeout(authTimeout);
        removeClient(projectId, socket);
      });
    } catch {
      socket.close(1011, 'Internal error');
    }
  });

  workspaceWss.on('connection', (socket, request) => {
    const remoteAddress = request.socket?.remoteAddress || null;
    if (!isLocalWorkspaceEnabled() || !isLocalSocket(remoteAddress)) {
      socket.close(4403, 'Forbidden');
      return;
    }

    addWorkspaceClient(socket);
    socket.send(
      JSON.stringify({
        type: 'workspace_connected',
        storePath: workspaceStore.getStorePath(),
      })
    );

    socket.on('close', () => {
      removeWorkspaceClient(socket);
    });
  });

  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname === '/api/v1/openclaw/ws') {
        openclawWss.handleUpgrade(request, socket, head, (ws) => {
          openclawWss.emit('connection', ws, request);
        });
        return;
      }
      if (url.pathname === '/api/v1/workspace/ws') {
        if (!isLocalWorkspaceEnabled() || !isLocalSocket(request.socket?.remoteAddress)) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
        workspaceWss.handleUpgrade(request, socket, head, (ws) => {
          workspaceWss.emit('connection', ws, request);
        });
        return;
      }
      socket.destroy();
    } catch {
      socket.destroy();
    }
  });

  return { app, server, wss: openclawWss, workspaceWss };
};

const app = createApp();

const startServer = async () => {
  try {
    console.log('🚀 Starting CogniCraft Backend Server...');

    const dbConnected = await testConnection();

    if (dbConnected && config.NODE_ENV === 'development') {
      console.log('🔄 Synchronizing database models...');
      await syncModels(false);
    }

    const { server } = createServer(app);
    if (isLocalWorkspaceEnabled()) {
      workspaceStore.startWatching((meta) => {
        broadcastWorkspaceUpdate(meta);
      });
    }
    server.listen(config.PORT, () => {
      console.log(`✅ Server running on port ${config.PORT}`);
      console.log(`📊 Environment: ${config.NODE_ENV}`);
      console.log(`🌐 Frontend URL: ${config.FRONTEND_URL}`);
      console.log(`📚 API Version: ${config.API_VERSION}`);
      console.log(`🔗 Health Check: http://localhost:${config.PORT}/health`);
      console.log(`🛡️  Rate Limit: ${config.RATE_LIMIT_MAX_REQUESTS} requests per ${config.RATE_LIMIT_WINDOW_MS}ms`);
      console.log(`🔌 OpenClaw WS: ws://localhost:${config.PORT}/api/v1/openclaw/ws`);
      if (isLocalWorkspaceEnabled()) {
        console.log(`🔌 Local Workspace Sync: ws://localhost:${config.PORT}/api/v1/workspace/ws (${workspaceStore.getStorePath()})`);
      }
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
};

if (process.env.NODE_ENV !== 'test') {
  startServer();
}

export default app;
