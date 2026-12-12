import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';
import {
  DEFAULT_N8N_BASE_URL,
  DEFAULT_SCHOOL_UUID,
  dispatchWorkflowWebhook,
  type BridgeTriggerInput,
} from './server/workflowBridge';

function readJsonBody(req: IncomingMessage): Promise<BridgeTriggerInput> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw) as BridgeTriggerInput);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function createWorkflowBridgeMiddleware(env: Record<string, string>): Connect.NextHandleFunction {
  return async (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/api/workflows/trigger') {
      next();
      return;
    }

    res.setHeader('Content-Type', 'application/json');

    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.end(JSON.stringify({ error: 'Method Not Allowed. Use POST.' }));
      return;
    }

    try {
      const body = await readJsonBody(req);
      const result = await dispatchWorkflowWebhook(body, {
        n8nBaseUrl: env.N8N_BASE_URL || process.env.N8N_BASE_URL || DEFAULT_N8N_BASE_URL,
        defaultSchoolId:
          env.VITE_DEFAULT_SCHOOL_ID ||
          process.env.VITE_DEFAULT_SCHOOL_ID ||
          DEFAULT_SCHOOL_UUID,
        webhookSecret: env.N8N_WEBHOOK_SECRET || process.env.N8N_WEBHOOK_SECRET,
      });

      res.statusCode = result.statusCode;
      res.end(JSON.stringify(result.body));
    } catch (err) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          status: 'failed',
          error: err instanceof Error ? err.message : 'Invalid JSON payload',
        })
      );
    }
  };
}

function workflowBridgePlugin(env: Record<string, string>): Plugin {
  const middleware = createWorkflowBridgeMiddleware(env);
  return {
    name: 'schoolos-workflow-bridge',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), workflowBridgePlugin(env)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
  };
});
