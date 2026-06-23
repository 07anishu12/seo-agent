import { ISecretProvider } from './secret-provider.interface.js';

export class EnvSecretProvider implements ISecretProvider {
  public async getSecret(key: string): Promise<string> {
    const val = process.env[key];
    if (!val) {
      throw new Error(`Secret not found for key: ${key}`);
    }
    return val;
  }
}
