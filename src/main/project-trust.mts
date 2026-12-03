import { hasTrustRequiringProjectResources, ProjectTrustStore, SettingsManager } from "@earendil-works/pi-coding-agent";

// Pi's SDK leaves project trust to the embedding host. Reuse its native
// saved decisions and global policy; never read project settings to decide
// whether those same settings should be trusted.
export async function resolveWorkspaceTrust(
  workspace: string,
  agentDir: string,
  confirm: () => Promise<boolean>,
): Promise<boolean> {
  const store = new ProjectTrustStore(agentDir);
  const saved = store.get(workspace);
  if (saved !== null) return saved;
  const policy = SettingsManager.create(workspace, agentDir, { projectTrusted: false }).getDefaultProjectTrust();
  if (policy !== "ask") return policy === "always";
  if (!hasTrustRequiringProjectResources(workspace)) return false;
  const trusted = await confirm();
  store.set(workspace, trusted);
  return trusted;
}
