import { getConfig } from "../config";
import { buildLoginPath } from "./redirectUtils";

/**
 * Full-page (window.location) redirect target for the login page of the *current* app.
 * Needed because the app may be mounted under a sub-path (e.g. admin at "/admin"),
 * while window.location works with absolute paths and ignores the router basename.
 */
export function getHardLoginUrl(currentLocation?: { pathname: string; search: string; hash: string }): string {
  const base = (getConfig().basePath ?? "").replace(/\/$/, "");
  if (!currentLocation) return `${base}/login`;

  let path = currentLocation.pathname;
  if (base && (path === base || path.startsWith(`${base}/`))) {
    path = path.slice(base.length) || "/";
  }
  const target = `${path}${currentLocation.search}${currentLocation.hash}`;
  return `${base}${target === "/" ? "/login" : buildLoginPath(target)}`;
}
