// The renderer CSP prohibits eval. Configure Zod before SDK schema construction.
import { config } from "zod/v4/core";
config({ jitless: true });
