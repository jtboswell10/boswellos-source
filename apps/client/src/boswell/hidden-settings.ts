// BoswellOS: upstream settings pages that belong to Docmost's paid editions or its cloud.
// We don't ship those, so their sidebar entries are hidden instead of showing upsells.
export const BOSWELL_HIDDEN_SETTINGS = new Set<string>([
  "/settings/account/api-keys",
  "/settings/billing",
  "/settings/security",
  "/settings/announcements",
  "/settings/verifications",
  "/settings/api-keys",
  "/settings/ai",
  "/settings/audit",
  "/settings/license",
]);
