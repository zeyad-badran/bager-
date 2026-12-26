/**
 * Addresses of the management pages.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01, FR-02, FR-03, FR-07 · slice 07b
 */
const root = (restaurantId: string) => `/staff/manage/${restaurantId}`;

export const MANAGE_PATHS = {
  password: "/staff/password",
  restaurant: root,
  /** The restaurant page with the next steps, shown once, right after the first branch (slice 07b item 6). */
  firstSteps: (restaurantId: string, branchId: string) => `${root(restaurantId)}?first=${branchId}`,
  staff: (restaurantId: string) => `${root(restaurantId)}/staff`,
  newBranch: (restaurantId: string) => `${root(restaurantId)}/branches/new`,
  branch: (restaurantId: string, branchId: string) => `${root(restaurantId)}/branches/${branchId}`,
  branchQr: (restaurantId: string, branchId: string) => `${root(restaurantId)}/branches/${branchId}/qr`,
} as const;
