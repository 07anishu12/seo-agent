import { IFeatureFlagProvider, FeatureFlagContext } from './feature-flag-provider.interface.js';

export interface FlagDefinition {
  enabled: boolean;
  environments?: string[];
  userIds?: string[];
  percentage?: number; // 0-100
  startTime?: Date;
}

export class InMemoryFeatureFlagProvider implements IFeatureFlagProvider {
  private flags = new Map<string, FlagDefinition>();

  constructor(initialFlags: Record<string, FlagDefinition> = {}) {
    for (const [key, val] of Object.entries(initialFlags)) {
      this.flags.set(key, val);
    }
  }

  public setFlag(flag: string, definition: FlagDefinition): void {
    this.flags.set(flag, definition);
  }

  public async isEnabled(flag: string, context?: FeatureFlagContext): Promise<boolean> {
    const def = this.flags.get(flag);
    if (!def) return false;
    if (!def.enabled) return false;

    const env = context?.environment || process.env['NODE_ENV'] || 'development';
    const userId = context?.userId;
    const time = context?.time || new Date();

    // 1. Environment Rollout
    if (def.environments && def.environments.length > 0) {
      if (!def.environments.includes(env)) {
        return false;
      }
    }

    // 2. Time Rollout
    if (def.startTime) {
      if (time.getTime() < def.startTime.getTime()) {
        return false;
      }
    }

    // 3. User Rollout
    if (def.userIds && def.userIds.length > 0) {
      if (!userId || !def.userIds.includes(userId)) {
        return false;
      }
    }

    // 4. Percentage Rollout (hash bucket calculation)
    if (def.percentage !== undefined) {
      if (!userId) return false;
      const hash = this.getSimpleHash(userId);
      const bucket = hash % 100;
      if (bucket >= def.percentage) {
        return false;
      }
    }

    return true;
  }

  private getSimpleHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash |= 0;
    }
    return Math.abs(hash);
  }
}
