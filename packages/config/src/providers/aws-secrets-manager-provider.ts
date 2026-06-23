import { ISecretProvider } from './secret-provider.interface.js';

export class AwsSecretsManagerProvider implements ISecretProvider {
  public async getSecret(key: string): Promise<string> {
    throw new Error(`AwsSecretsManagerProvider is not implemented yet. Attempted key: ${key}`);
  }
}
