import { ISecretProvider } from './secret-provider.interface.js';

export class AzureKeyVaultProvider implements ISecretProvider {
  public async getSecret(key: string): Promise<string> {
    throw new Error(`AzureKeyVaultProvider is not implemented yet. Attempted key: ${key}`);
  }
}
