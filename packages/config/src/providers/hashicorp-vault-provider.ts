import { ISecretProvider } from './secret-provider.interface.js';

export class HashicorpVaultProvider implements ISecretProvider {
  public async getSecret(key: string): Promise<string> {
    throw new Error(`HashicorpVaultProvider is not implemented yet. Attempted key: ${key}`);
  }
}
