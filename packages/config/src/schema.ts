import { z } from 'zod';

export const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().min(1).default('aniket-platform'),
  APP_VERSION: z.string().min(1).default('1.0.0'),
  
  DATABASE_URL: z.string().url({ message: "DATABASE_URL must be a valid connection URL" }),
  DB_POOL_MIN: z.coerce.number().int().nonnegative().default(2),
  DB_POOL_MAX: z.coerce.number().int().positive().default(15),
  DB_TIMEOUT: z.coerce.number().int().positive().default(30000),
  
  REDIS_URL: z.string().url({ message: "REDIS_URL must be a valid Redis connection URL" }),
  REDIS_POOL_MAX: z.coerce.number().int().positive().default(10),
  
  JWT_SECRET: z.string().min(32, { message: "JWT_SECRET must be at least 32 characters long" }),
  JWT_ACCESS_TTL: z.string().min(1).default('15m'),
  JWT_REFRESH_TTL: z.string().min(1).default('7d'),
  
  GCP_PROJECT_ID: z.string().min(1),
  STORAGE_BUCKET_NAME: z.string().min(1),
  
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  LOG_JSON: z.coerce.boolean().default(true),
  
  SENDGRID_API_KEY: z.string().min(1).default('SG.mock_key'),
  EMAIL_SENDER: z.string().email().default('noreply@aniket.dev'),
  
  OPENAI_API_KEY: z.string().min(1).default('sk-mock'),
  GEMINI_API_KEY: z.string().min(1).default('AIzaSy-mock'),
  CLAUDE_API_KEY: z.string().min(1).default('sk-ant-mock'),
  
  CMS_PROVIDER: z.enum(['wordpress', 'contentful', 'sanity', 'mock']).default('mock'),
  CMS_API_TOKEN: z.string().min(1).default('mock-token'),
  
  MONITORING_ENABLED: z.coerce.boolean().default(true),
  SLO_LATENCY_MS: z.coerce.number().int().positive().default(350),
  
  INITIAL_FEATURES: z.string().default('enable-beta-features')
});

export type RawEnv = z.infer<typeof envSchema>;

export interface AppConfig {
  readonly port: number;
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly appName: string;
  readonly version: string;
}

export interface DatabaseConfig {
  readonly url: string;
  readonly poolMin: number;
  readonly poolMax: number;
  readonly timeoutMs: number;
}

export interface CacheConfig {
  readonly url: string;
  readonly poolMax: number;
}

export interface AuthConfig {
  readonly jwtSecret: string;
  readonly accessTtl: string;
  readonly refreshTtl: string;
}

export interface StorageConfig {
  readonly gcpProjectId: string;
  readonly bucketName: string;
}

export interface LoggingConfig {
  readonly level: 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  readonly json: boolean;
}

export interface EmailConfig {
  readonly apiKey: string;
  readonly sender: string;
}

export interface AiConfig {
  readonly openaiKey: string;
  readonly geminiKey: string;
  readonly claudeKey: string;
}

export interface CmsConfig {
  readonly provider: 'wordpress' | 'contentful' | 'sanity' | 'mock';
  readonly apiToken: string;
}

export interface MonitoringConfig {
  readonly enabled: boolean;
  readonly sloLatencyMs: number;
}

export interface FeaturesConfig {
  readonly initialFlags: string[];
}

export interface SystemConfig {
  readonly app: AppConfig;
  readonly database: DatabaseConfig;
  readonly cache: CacheConfig;
  readonly auth: AuthConfig;
  readonly storage: StorageConfig;
  readonly logging: LoggingConfig;
  readonly email: EmailConfig;
  readonly ai: AiConfig;
  readonly cms: CmsConfig;
  readonly monitoring: MonitoringConfig;
  readonly features: FeaturesConfig;
}

export function mapRawEnvToConfig(raw: RawEnv): SystemConfig {
  const config: SystemConfig = {
    app: {
      port: raw.PORT,
      nodeEnv: raw.NODE_ENV,
      appName: raw.APP_NAME,
      version: raw.APP_VERSION
    },
    database: {
      url: raw.DATABASE_URL,
      poolMin: raw.DB_POOL_MIN,
      poolMax: raw.DB_POOL_MAX,
      timeoutMs: raw.DB_TIMEOUT
    },
    cache: {
      url: raw.REDIS_URL,
      poolMax: raw.REDIS_POOL_MAX
    },
    auth: {
      jwtSecret: raw.JWT_SECRET,
      accessTtl: raw.JWT_ACCESS_TTL,
      refreshTtl: raw.JWT_REFRESH_TTL
    },
    storage: {
      gcpProjectId: raw.GCP_PROJECT_ID,
      bucketName: raw.STORAGE_BUCKET_NAME
    },
    logging: {
      level: raw.LOG_LEVEL,
      json: raw.LOG_JSON
    },
    email: {
      apiKey: raw.SENDGRID_API_KEY,
      sender: raw.EMAIL_SENDER
    },
    ai: {
      openaiKey: raw.OPENAI_API_KEY,
      geminiKey: raw.GEMINI_API_KEY,
      claudeKey: raw.CLAUDE_API_KEY
    },
    cms: {
      provider: raw.CMS_PROVIDER,
      apiToken: raw.CMS_API_TOKEN
    },
    monitoring: {
      enabled: raw.MONITORING_ENABLED,
      sloLatencyMs: raw.SLO_LATENCY_MS
    },
    features: {
      initialFlags: raw.INITIAL_FEATURES.split(',').map(s => s.trim()).filter(Boolean)
    }
  };

  return deepFreeze(config);
}

function deepFreeze<T extends Record<string, any>>(obj: T): T {
  Object.freeze(obj);
  Object.getOwnPropertyNames(obj).forEach((prop) => {
    const value = obj[prop];
    if (value !== null && (typeof value === 'object' || typeof value === 'function') && !Object.isFrozen(value)) {
      deepFreeze(value);
    }
  });
  return obj;
}
