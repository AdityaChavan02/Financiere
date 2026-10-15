import { useAuthStatus, useMe } from "@/lib/queries";

/**
 * The product's name comes from the server (it is configuration, not code), so a deployment can carry its
 * own. This constant is only what shows for the instant before the server has answered.
 */
export const FALLBACK_PRODUCT_NAME = "Financiere";

export function useProductName(): string {
  const me = useMe();
  const status = useAuthStatus();
  return me.data?.product?.name ?? status.data?.product?.name ?? FALLBACK_PRODUCT_NAME;
}
