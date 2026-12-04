/** Non-secret provider status crossing the desktop IPC boundary. */
export interface ProviderAuthStatus {
  id: string;
  name: string;
  configured: boolean;
  stored: boolean;
  oauth: boolean;
}

export interface ApiKeyBridge {
  listProviderAuth(): Promise<ProviderAuthStatus[]>;
  saveApiKey(providerId: string, key: string): Promise<void>;
  removeApiKey(providerId: string): Promise<void>;
}
