import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ModelRuntime, readStoredCredential } from "@earendil-works/pi-coding-agent";
import type { ApiKeyBridge } from "../shared/api-keys.js";

// Only bind a direct reference used both as the API key and a header value.
// Other header variables may be unrelated credentials or routing configuration.
function reference(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})$/.exec(value);
  return match?.[1] ?? match?.[2];
}

async function headerKeyVariable(modelsPath: string, providerId: string): Promise<string | undefined> {
  let text: string;
  try { text = await readFile(modelsPath, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const config = JSON.parse(text.replace(/^\uFEFF/, "")) as {
    providers?: Record<string, { apiKey?: unknown; headers?: Record<string, unknown> }>;
  };
  if (!config.providers || !Object.hasOwn(config.providers, providerId)) return undefined;
  const provider = config.providers[providerId];
  const variable = reference(provider?.apiKey);
  return variable && Object.values(provider?.headers ?? {}).some(value => reference(value) === variable)
    ? variable : undefined;
}

// Pi interprets dollar references and leading exclamation marks in stored keys.
// Treat user-entered keys as literal secrets, never credential commands.
function literalKey(value: string): string {
  const escaped = value.replaceAll("$", () => "$$");
  return escaped.startsWith("!") ? "$" + escaped : escaped;
}

export function createApiKeyBridge(agentDir: string): ApiKeyBridge {
  const authPath = join(agentDir, "auth.json");
  const modelsPath = join(agentDir, "models.json");
  // Use a short-lived native runtime for profile-level credential operations.
  // Do not share the session runtime: extension providers are session-local.
  const runtime = () => ModelRuntime.create({ authPath, modelsPath, allowModelNetwork: false });
  let pending = Promise.resolve();
  const serialize = <T,>(operation: () => Promise<T>): Promise<T> => {
    const result = pending.then(operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  };
  const requireProvider = (models: ModelRuntime, id: string) => {
    const provider = models.getProvider(id);
    if (!provider?.auth.apiKey?.login) throw new Error("Provider does not support API key setup");
    return provider;
  };
  const rejectOAuth = (providerId: string) => {
    const credential = readStoredCredential(providerId, authPath);
    if (credential?.type === "oauth") throw new Error("Existing OAuth credentials must be managed through Pi");
    return credential;
  };
  return {
    listProviderAuth: () => serialize(async () => {
      const models = await runtime();
      const stored = new Map((await models.listCredentials()).map(item => [item.providerId, item.type]));
      return models.getProviders().filter(p => p.auth.apiKey?.login).map(p => ({
        id: p.id, name: p.name, configured: models.hasConfiguredAuth(p.id),
        stored: stored.get(p.id) === "api_key", oauth: stored.get(p.id) === "oauth",
      })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    }),
    saveApiKey: (providerId, key) => serialize(async () => {
      if (!key.trim() || key.length > 16384 || Array.from(key).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw new Error("Invalid API key");
      const models = await runtime();
      const provider = requireProvider(models, providerId);
      const previous = rejectOAuth(providerId);
      const variable = await headerKeyVariable(modelsPath, providerId);
      const apiKey = provider.auth.apiKey!;
      const login = apiKey.login!;
      // Reuse Pi's native login/store path. The temporary registration only
      // enriches the resulting credential with provider-local header values.
      // It never registers a provider in a live session.
      models.registerNativeProvider({
        ...provider,
        auth: { ...provider.auth, apiKey: { ...apiKey, login: async interaction => {
          rejectOAuth(providerId);
          const credential = await login(interaction);
          if (!credential.key) throw new Error("Provider requires additional authentication configuration");
          const env = { ...previous?.env, ...credential.env, ...(variable ? { [variable]: key } : {}) };
          return { ...credential, key: literalKey(credential.key), ...(Object.keys(env).length ? { env } : {}) };
        } } },
      });
      let prompted = false;
      await models.login(providerId, "api_key", {
        prompt: async prompt => {
          if (prompt.type !== "secret" || prompted) throw new Error("Provider requires additional authentication configuration");
          prompted = true;
          return key;
        },
        notify: () => {},
      });
    }),
    removeApiKey: providerId => serialize(async () => {
      const models = await runtime();
      requireProvider(models, providerId);
      if (rejectOAuth(providerId)?.type === "api_key") await models.logout(providerId);
    }),
  };
}
