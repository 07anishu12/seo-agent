export interface FeatureFlagContext {
  userId?: string;
  environment?: string;
  userAttributes?: Record<string, unknown>;
  time?: Date;
}

export interface IFeatureFlagProvider {
  isEnabled(flag: string, context?: FeatureFlagContext): Promise<boolean>;
}
