import { ISecretProvider } from './secret-provider.interface.js';

export class GoogleSecretManagerProvider implements ISecretProvider {
  public async getSecret(key: string): Promise<string> {
    // Stub implementation to be fulfilled in Phase 2
    throw new Error(`GoogleSecretManagerProvider is not implemented yet. Attempted key: ${key}`);
  }
}
