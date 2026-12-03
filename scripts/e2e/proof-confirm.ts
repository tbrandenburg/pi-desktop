// Loaded by Pi's normal extension discovery in the isolated E2E agent dir.
export default function (pi) {
  pi.registerTool({
    name: "proof_confirm",
    label: "Proof confirmation",
    description: "Ask before returning a synthetic value",
    parameters: { type: "object", properties: {} },
    async execute(_id, _params, _signal, _update, ctx) {
      const allowed = await ctx.ui.confirm("Proof approval", "Allow fixture tool?");
      return { content: [{ type: "text", text: allowed ? "fixture-allowed" : "fixture-denied" }], details: {} };
    },
  });
}
