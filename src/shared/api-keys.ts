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

/** Renderer-only subscription to the native menu action; no IPC event is exposed. */
export interface ApiKeyMenuBridge extends ApiKeyBridge {
  onManageApiKeys(listener: () => void): () => void;
}
