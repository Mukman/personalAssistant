import { safeEqual } from "./security";

/** The web app is protected by APP_PASSWORD, sent in the x-app-password header. */
export function isAppAuthorized(req: Request): boolean {
  const password = process.env.APP_PASSWORD;
  if (!password) return true;
  return safeEqual(req.headers.get("x-app-password"), password);
}
