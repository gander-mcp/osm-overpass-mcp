import { get } from "node:http";
import { isIPv6 } from "node:net";

const { OVERPASS_MCP_ALLOWED_HOSTS = "", OVERPASS_MCP_PORT } = process.env;
// The server answers 403 to a Host it does not allow, so send an allowed one.
const name =
  OVERPASS_MCP_ALLOWED_HOSTS.split(",")
    .map((name) => name.trim())
    .find(Boolean) ?? "localhost";
const host = isIPv6(name) ? `[${name}]` : name;

get(
  {
    host: "127.0.0.1",
    path: "/health",
    // Blank counts as unset, as in the server.
    port: OVERPASS_MCP_PORT?.trim() || 3000,
    headers: { host },
  },
  (res) => process.exit(res.statusCode === 200 ? 0 : 1),
).on("error", () => process.exit(1));
