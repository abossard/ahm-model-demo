import { config } from "zod";

// MCP Views forbid dynamic code generation under their content security policy.
config({ jitless: true });
