import { timingSafeEqual } from "node:crypto";

export type AdminAuthorization =
  "authorized" | "not_configured" | "unauthorized";

export function checkAdminAuthorization(request: Request): AdminAuthorization {
  const expected = process.env.YUNI_ADMIN_TOKEN;
  if (!expected) return "not_configured";

  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) return "unauthorized";

  const supplied = Buffer.from(match[1]);
  const configured = Buffer.from(expected);
  if (
    supplied.length !== configured.length ||
    !timingSafeEqual(supplied, configured)
  ) {
    return "unauthorized";
  }
  return "authorized";
}
