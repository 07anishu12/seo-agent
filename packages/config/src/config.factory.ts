import dotenv from 'dotenv';
import path from 'path';
import { envSchema, mapRawEnvToConfig } from './schema.js';
import { ConfigService } from './config.service.js';
import { EnvSecretProvider } from './providers/env-secret-provider.js';
import { InMemoryFeatureFlagProvider } from './providers/in-memory-feature-flag-provider.js';

export class ConfigFactory {
  public static create(envPath?: string): ConfigService {
    const nodeEnv = process.env['NODE_ENV'] || 'development';
    const cwd = process.cwd();

    // Load configurations following precedence: .env.local -> .env.{environment} -> .env
    dotenv.config({ path: path.resolve(cwd, '.env.local') });
    dotenv.config({ path: envPath || path.resolve(cwd, `.env.${nodeEnv}`) });
    dotenv.config({ path: path.resolve(cwd, '.env') });

    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      console.error('\n❌ CRITICAL: Configuration Startup Validation Failed!');
      console.error('The following environment variables are invalid or missing:');
      console.error(JSON.stringify(parsed.error.format(), null, 2));
      throw new Error('SYSTEM_BOOTSTRAP_FAILURE: Invalid environment configurations');
    }

    const systemConfig = mapRawEnvToConfig(parsed.data);

    const secretProvider = new EnvSecretProvider();
    const featureFlagProvider = new InMemoryFeatureFlagProvider({
      'enable-beta-features': {
        enabled: systemConfig.app.nodeEnv !== 'production'
      }
    });

    const service = new ConfigService(systemConfig, secretProvider, featureFlagProvider);

    this.printDiagnosticsReport(systemConfig);

    return service;
  }

  private static printDiagnosticsReport(config: any): void {
    console.info('\n======================================================');
    console.info('🚀 SYSTEM RUNTIME INVOCATION REPORT');
    console.info('======================================================');
    console.info(`Application:    ${config.app.appName}`);
    console.info(`Version:        ${config.app.version}`);
    console.info(`Environment:    ${config.app.nodeEnv}`);
    console.info('------------------------------------------------------');
    console.info('Loaded Config Namespaces:');
    console.info('  - app');
    console.info('  - database');
    console.info('  - cache');
    console.info('  - auth');
    console.info('  - storage');
    console.info('  - logging');
    console.info('  - email');
    console.info('  - ai');
    console.info('  - cms');
    console.info('  - monitoring');
    console.info('  - features');
    console.info('------------------------------------------------------');
    console.info('Secret Provider:  [EnvSecretProvider]');
    console.info('Feature Flags:    [InMemoryFeatureFlagProvider]');
    console.info('Configuration:    [VALID & SECURELY FROZEN]');
    
    const missingOptionalVars: string[] = [];
    if (!process.env['OPENAI_API_KEY'] || process.env['OPENAI_API_KEY'] === 'sk-mock') {
      missingOptionalVars.push('OPENAI_API_KEY (using default mock)');
    }
    if (!process.env['GEMINI_API_KEY'] || process.env['GEMINI_API_KEY'] === 'AIzaSy-mock') {
      missingOptionalVars.push('GEMINI_API_KEY (using default mock)');
    }
    
    if (missingOptionalVars.length > 0) {
      console.warn('⚠️  Diagnostics Warnings (Non-Critical):');
      missingOptionalVars.forEach((warn) => {
        console.warn(`  - ${warn}`);
      });
    }
    console.info('======================================================\n');
  }
}
