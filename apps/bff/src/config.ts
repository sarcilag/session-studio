export interface BffConfig {
  port: number;
  apiBaseUrl: string;
  catalogBaseUrl: string;
  featureScheduling: boolean;
  logLevel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BffConfig {
  return {
    port: Number(env.BFF_PORT ?? 4002),
    apiBaseUrl: (env.API_BASE_URL ?? 'http://localhost:4001').replace(/\/+$/, ''),
    catalogBaseUrl: (env.CATALOG_BASE_URL ?? 'http://localhost:4003').replace(/\/+$/, ''),
    featureScheduling: env.FEATURE_SCHEDULING !== 'false',
    logLevel: env.LOG_LEVEL ?? 'info',
  };
}
