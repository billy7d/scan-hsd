import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  accountId: 'ac81d391393bb56ec97e9a827377c93b',
  worker: {
    name: 'kho-an-dam',
    entrypoint,
    compatibilityDate: '2026-12-29',
    workersDev: false,
    domains: ['kho.metraphuong.com'],
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true, headSamplingRate: 0.05 },
      issues: { enabled: true },
    },
    env: {
      ASSETS: bindings.assets(),
      STOCK_API_KEY: bindings.secret(),
      STOCK_API_URL: bindings.text('https://metraphuong.com/api/stock'),
      CF_ACCESS_TEAM_DOMAIN: bindings.text('metraphuong.cloudflareaccess.com'),
      CF_ACCESS_AUD: bindings.text('cd45a276b7e5454104d61b6198ca38d8d007393deeb3884e53b108ef29754332'),
      ALLOWED_EMAILS: bindings.text('phuonganhbs2000@gmail.com,billy7d95@gmail.com'),
    },
  },
});
