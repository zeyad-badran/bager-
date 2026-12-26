/**
 * Canonical UUID text form.
 *
 * Module:   staff-access (manage)
 * Serves:   AT-11 (a malformed id is "not found", and never reaches the database) · slice 07b
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);
