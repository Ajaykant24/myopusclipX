export const SITE_NAME = "Memeclipper";
export const COMPANY_NAME = "Memeclipper";
export const COMPANY_REGISTRATION_NUMBER = "";
export const COMPANY_REGISTERED_ADDRESS = "";
export const COMPANY_PHONE = "";
export const DEFAULT_SITE_URL = "http://localhost:3107";
export const HOSTED_APP_URL = DEFAULT_SITE_URL;
export const UPSTREAM_NAME = "Memeclipper";
export const UPSTREAM_SITE_URL = DEFAULT_SITE_URL;
export const GITHUB_URL = "https://github.com/Ajaykant24/myopusclip";
export const SOURCE_LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`;
export const DISCORD_COMMUNITY_URL = DEFAULT_SITE_URL;
/** The hosted MCP server's Streamable HTTP endpoint (legacy SSE clients use `/sse`). */
export const HOSTED_MCP_URL = `${DEFAULT_SITE_URL}/mcp`;

/** MCP endpoint shown in setup snippets; self-hosters set NEXT_PUBLIC_MCP_URL. */
export function getMcpUrl() {
  const value = process.env.NEXT_PUBLIC_MCP_URL?.trim();
  if (!value) return HOSTED_MCP_URL;
  try {
    return new URL(value).toString().replace(/\/$/, "");
  } catch {
    return HOSTED_MCP_URL;
  }
}
export const APP_STORE_ID = "6784760040";
export const APP_STORE_URL = `https://apps.apple.com/us/app/supoclip/id${APP_STORE_ID}`;
export const PRODUCT_HUNT_URL =
  "https://www.producthunt.com/products/supoclip?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-supoclip";
/** Product Hunt's launch badge; it shows the live upvote count once the launch is up. */
export const PRODUCT_HUNT_BADGE_URL =
  "https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1276786&theme=dark";

/** Opens the App Store's offer-code redemption for a creator's custom code (the "Creator offer"). */
export function appStoreRedeemUrl(code: string) {
  return `https://apps.apple.com/redeem?ctx=offercodes&id=${APP_STORE_ID}&code=${encodeURIComponent(code.toUpperCase())}`;
}

export function getSiteUrl() {
  try {
    return new URL(process.env.NEXT_PUBLIC_APP_URL || DEFAULT_SITE_URL).origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}
