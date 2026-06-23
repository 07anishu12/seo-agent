import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { envSchema, mapRawEnvToConfig } from './schema.js';
import { EnvSecretProvider } from './providers/env-secret-provider.js';
import { InMemoryFeatureFlagProvider } from './providers/in-memory-feature-flag-provider.js';
import { ConfigService } from './config.service.js';

describe('Configuration Module Tests', () => {
  const mockEnv = {
    PORT: '8080',
    NODE_ENV: 'development',
    APP_NAME: 'aniket-platform',
    APP_VERSION: '1.0.0',
    DATABASE_URL: 'postgresql://aniket_user:aniket_password@localhost:5432/aniket_db',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'super_secret_jwt_signing_key_at_least_32_chars_long',
    GCP_PROJECT_ID: 'aniket-dev-project',
    STORAGE_BUCKET_NAME: 'aniket-dev-bucket',
    LOG_LEVEL: 'info',
    LOG_JSON: 'true',
    SENDGRID_API_KEY: 'SG.test_key',
    EMAIL_SENDER: 'test@aniket.dev',
    OPENAI_API_KEY: 'sk-test',
    GEMINI_API_KEY: 'AIzaSy-test',
    CLAUDE_API_KEY: 'sk-ant-test',
    CMS_PROVIDER: 'mock',
    CMS_API_TOKEN: 'mock-token',
    MONITORING_ENABLED: 'true',
    SLO_LATENCY_MS: '350',
    INITIAL_FEATURES: 'feature-a,feature-b'
  };

  describe('Zod Schema & Mapper', () => {
    it('should validate and parse correct environment variables', () => {
      const parsed = envSchema.safeParse(mockEnv);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        const config = mapRawEnvToConfig(parsed.data);
        expect(config.app.port).toBe(8080);
        expect(config.database.url).toBe(mockEnv.DATABASE_URL);
        expect(config.auth.jwtSecret).toBe(mockEnv.JWT_SECRET);
        expect(config.features.initialFlags).toEqual(['feature-a', 'feature-b']);
      }
    });

    it('should throw validation error on short JWT_SECRET', () => {
      const invalidEnv = { ...mockEnv, JWT_SECRET: 'short_key' };
      const parsed = envSchema.safeParse(invalidEnv);
      expect(parsed.success).toBe(false);
    });

    it('should throw validation error on invalid database URL', () => {
      const invalidEnv = { ...mockEnv, DATABASE_URL: 'not-a-url' };
      const parsed = envSchema.safeParse(invalidEnv);
      expect(parsed.success).toBe(false);
    });
  });

  describe('EnvSecretProvider', () => {
    let originalEnv: NodeJS.ProcessEnv;

    beforeEach(() => {
      originalEnv = { ...process.env };
    });

    afterEach(() => {
      process.env = originalEnv;
    });

    it('should resolve defined secret from env vars', async () => {
      process.env['MY_SECRET_KEY'] = 'my-secret-val';
      const provider = new EnvSecretProvider();
      const val = await provider.getSecret('MY_SECRET_KEY');
      expect(val).toBe('my-secret-val');
    });

    it('should throw when secret key is not in env vars', async () => {
      const provider = new EnvSecretProvider();
      await expect(provider.getSecret('MISSING_KEY')).rejects.toThrow();
    });
  });

  describe('InMemoryFeatureFlagProvider', () => {
    it('should return false for missing flags', async () => {
      const provider = new InMemoryFeatureFlagProvider();
      const enabled = await provider.isEnabled('non-existing-flag');
      expect(enabled).toBe(false);
    });

    it('should handle boolean toggle flags', async () => {
      const provider = new InMemoryFeatureFlagProvider({
        'flag-enabled': { enabled: true },
        'flag-disabled': { enabled: false }
      });
      expect(await provider.isEnabled('flag-enabled')).toBe(true);
      expect(await provider.isEnabled('flag-disabled')).toBe(false);
    });

    it('should restrict rollout to specific environment list', async () => {
      const provider = new InMemoryFeatureFlagProvider({
        'flag-env': { enabled: true, environments: ['production'] }
      });
      expect(await provider.isEnabled('flag-env', { environment: 'production' })).toBe(true);
      expect(await provider.isEnabled('flag-env', { environment: 'development' })).toBe(false);
    });

    it('should restrict rollout to specific user whitelist', async () => {
      const provider = new InMemoryFeatureFlagProvider({
        'flag-user': { enabled: true, userIds: ['user-1', 'user-2'] }
      });
      expect(await provider.isEnabled('flag-user', { userId: 'user-1' })).toBe(true);
      expect(await provider.isEnabled('flag-user', { userId: 'user-9' })).toBe(false);
      expect(await provider.isEnabled('flag-user')).toBe(false);
    });

    it('should correctly evaluate percentage rollout consistency', async () => {
      const provider = new InMemoryFeatureFlagProvider({
        'flag-pct': { enabled: true, percentage: 50 }
      });
      const result1 = await provider.isEnabled('flag-pct', { userId: 'candidate-99' });
      const result2 = await provider.isEnabled('flag-pct', { userId: 'candidate-99' });
      expect(result1).toBe(result2);
    });

    it('should handle time rollout activation constraints', async () => {
      const provider = new InMemoryFeatureFlagProvider({
        'flag-time': { enabled: true, startTime: new Date('2026-06-23T12:00:00Z') }
      });
      const beforeTime = new Date('2026-06-23T11:59:00Z');
      const afterTime = new Date('2026-06-23T12:01:00Z');
      expect(await provider.isEnabled('flag-time', { time: beforeTime })).toBe(false);
      expect(await provider.isEnabled('flag-time', { time: afterTime })).toBe(true);
    });
  });

  describe('ConfigService', () => {
    it('should expose frozen config structures and block runtime overrides', () => {
      const parsed = envSchema.parse(mockEnv);
      const systemConfig = mapRawEnvToConfig(parsed);
      const secretProvider = new EnvSecretProvider();
      const flagProvider = new InMemoryFeatureFlagProvider();
      const service = new ConfigService(systemConfig, secretProvider, flagProvider);
      
      expect(service.app.port).toBe(8080);
      expect(service.isDevelopment()).toBe(true);
      expect(() => {
        (service.app as any).port = 9090;
      }).toThrow();
    });
  });
});
