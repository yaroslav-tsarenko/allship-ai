import "server-only";
import { env } from "@/env";

export const adminNeeds2fa = () => env.ADMIN_REQUIRE_2FA !== "false";
export const adminSecured = (twoFactorEnabled: boolean | null | undefined) => !adminNeeds2fa() || Boolean(twoFactorEnabled);
