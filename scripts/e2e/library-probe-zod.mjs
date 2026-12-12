// Disable JIT before SDK schema construction in a strict-CSP renderer.
import { config } from "zod/v4/core";
config({ jitless: true });
