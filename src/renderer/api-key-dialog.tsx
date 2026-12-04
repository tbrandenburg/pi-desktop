import { useEffect, useState } from "react";
import { usePiRuntimeExtras } from "@assistant-ui/react-pi";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ProviderAuthStatus } from "../shared/api-keys.js";

export function ApiKeyDialog({ target, onClose, onChanged }: {
  target: string | null | undefined; onClose: () => void; onChanged: () => void;
}) {
  const { status } = usePiRuntimeExtras();
  return <Dialog open={target !== undefined} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Manage API keys</DialogTitle>
        <DialogDescription>Keys are stored locally in your Pi profile (not encrypted). Configured does not mean the key has been validated.</DialogDescription>
      </DialogHeader>
      {target !== undefined && <CredentialForm key={target ?? ""} target={target} disabled={status === "running"} onChanged={onChanged} />}
    </DialogContent>
  </Dialog>;
}

function CredentialForm({ target, disabled, onChanged }: { target: string | null; disabled: boolean; onChanged: () => void }) {
  const [providers, setProviders] = useState<ProviderAuthStatus[]>([]);
  const [selected, setSelected] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    void window.pi.listProviderAuth().then(items => {
      if (active) {
        setProviders(items);
        setSelected(target === null ? items[0]?.id ?? "" : items.some(p => p.id === target) ? target : "");
      }
    }).catch(() => { if (active) setError("Could not load providers."); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [target]);
  const provider = providers.find(p => p.id === selected);
  const change = async (remove: boolean) => {
    if (disabled) return;
    setBusy(true); setError(""); setMessage("");
    try {
      if (remove) await window.pi.removeApiKey(selected);
      else await window.pi.saveApiKey(selected, key);
      setKey("");
      onChanged();
      setProviders(await window.pi.listProviderAuth());
      setMessage(remove ? "Stored key removed." : "API key saved.");
    } catch { setError("Could not manage API key. Check the provider configuration and try again."); }
    finally { setBusy(false); }
  };
  return <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (!disabled && !busy && provider && !provider.oauth && key.trim()) void change(false); }}>
    <label className="grid gap-1">
      Provider
      <select aria-label="Provider" className="w-full rounded-md border bg-background p-2" value={selected} disabled={busy}
        onChange={event => { setSelected(event.target.value); setKey(""); setError(""); setMessage(""); }}>
        <option value="" disabled>{providers.length ? "Select a provider" : "No API key providers available"}</option>
        {providers.map(p => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}
      </select>
    </label>
    {!busy && !error && target !== null && !providers.some(p => p.id === target) && <p role="status">API key setup is not available here for {target}. Use the existing Pi provider setup.</p>}
    {disabled && <p role="status">Wait for the current response to finish before changing API keys.</p>}
    {provider && <>
      <p className="text-muted-foreground text-xs">{provider.oauth ? "Signed in with OAuth. Manage this credential through Pi." :
        provider.configured ? provider.stored ? "Stored API key configured" : "Configured through Pi or environment" : "Not configured"}</p>
      {!provider.oauth && <label className="grid gap-1">
        API key
        <input aria-label="API key" type="password" autoComplete="off" spellCheck={false} value={key} maxLength={16384}
          className="w-full rounded-md border bg-background p-2" disabled={disabled || busy} onChange={event => setKey(event.target.value)} />
      </label>}
      {!provider.oauth && <div className="flex flex-wrap justify-end gap-2">
        {provider.stored && <Button type="button" variant="outline" disabled={disabled || busy} onClick={() => void change(true)}>Remove key</Button>}
        <Button type="submit" disabled={disabled || busy || !key.trim()}>{provider.stored ? "Replace API key" : "Save API key"}</Button>
      </div>}
    </>}
    {busy && <p role="status">Loading…</p>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </form>;
}
