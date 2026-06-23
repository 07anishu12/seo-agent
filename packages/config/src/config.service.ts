import { SystemConfig } from './schema.js';
import { ISecretProvider } from './providers/secret-provider.interface.js';
import { IFeatureFlagProvider, FeatureFlagContext } from './providers/feature-flag-provider.interface.js';

export class ConfigService {
  constructor(
    private readonly config: SystemConfig,
    private readonly secretProvider: ISecretProvider,
    private readonly featureFlagProvider: IFeatureFlagProvider
  ) {}

  public get app() {
    return this.config.app;
  }

  public get database() {
    return this.config.database;
  }

  public get cache() {
    return this.config.cache;
  }

  public get auth() {
    return this.config.auth;
  }

  public get storage() {
    return this.config.storage;
  }

  public get logging() {
    return this.config.logging;
  }

  public get email() {
    return this.config.email;
  }

  public get ai() {
    return this.config.ai;
  }

  public get cms() {
    return this.config.cms;
  }

  public get monitoring() {
    return this.config.monitoring;
  }

  public get features() {
    return this.config.features;
  }

  public isDevelopment(): boolean {
    return this.config.app.nodeEnv === 'development';
  }

  public isTest(): boolean {
    return this.config.app.nodeEnv === 'test';
  }

  public isProduction(): boolean {
    return this.config.app.nodeEnv === 'production';
  }

  public async getSecret(key: string): Promise<string> {
    return this.secretProvider.getSecret(key);
  }

  public async isFeatureEnabled(flag: string, context?: FeatureFlagContext): Promise<boolean> {
    return this.featureFlagProvider.isEnabled(flag, context);
  }
}
