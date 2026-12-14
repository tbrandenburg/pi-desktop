// Pi 1.10 exposes these preflight failures as error text, not typed auth errors.
// Keep the compatibility mapping at the desktop presentation boundary. Do not
// classify arbitrary provider HTTP errors (401/403 can have other causes).
export function missingApiKey(error: string): { provider?: string } | undefined {
  const message = error.replace(/^(?:(?:Error|MessageNotSentError): |Error invoking remote method 'pi:(?:sendMessage|setModel|createThread|getAvailableModels|getThread)': )+/, "");
  const missing = /^No API key found for ([^\r\n]+)\.(?:\r?\n|$)/.exec(message);
  if (missing) return missing[1] === "the selected model" ? {} : { provider: missing[1] };
  const selection = /^No API key for ([^/\r\n]+)\/[^\r\n]+$/.exec(message);
  if (selection) return { provider: selection[1] };
  if (/^No (?:model selected|models available)\.(?:\s|$)/.test(message)) return {};
  return undefined;
}
