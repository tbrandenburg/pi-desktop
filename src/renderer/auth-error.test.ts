import { expect, it } from "vitest";
import { missingApiKey } from "./auth-error";

it("recognizes Pi's missing-key errors, including the Electron wrapper", () => {
  expect(missingApiKey("Error: Error invoking remote method 'pi:sendMessage': Error: No API key found for gateway.example.\n\nUse /login to log into a provider via OAuth or API key.")).toEqual({ provider: "gateway.example" });
  expect(missingApiKey("Error: Error invoking remote method 'pi:setModel': Error: No API key for gateway/model/variant")).toEqual({ provider: "gateway" });
  expect(missingApiKey("No API key found for the selected model.\n\nUse /login")).toEqual({});
});

it("offers general setup when there is no selected model, without guessing a provider", () => {
  expect(missingApiKey("Error: No model selected.\n\nUse /login")).toEqual({});
  expect(missingApiKey("No models available. Use /login")).toEqual({});
});

it("preserves unrelated, provider HTTP and OAuth errors", () => {
  for (const error of [
    "401 Unauthorized", "403 Forbidden", "Authentication failed for \"openai-codex\".",
    "Restart pi-desktop to reload agent resources.", "Unexpected error: No API key for gateway/model",
    "Error: Provider request failed: No model selected.",
  ]) expect(missingApiKey(error)).toBeUndefined();
});
