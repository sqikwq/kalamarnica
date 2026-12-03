import { PermissionFlagsBits } from 'discord.js';

/** Minimal role-cache surface used by {@link hasAdminRole}. */
export interface AdminRoleCache {
  has(roleId: string): boolean;
}

/**
 * Structural view of a guild member covering both discord.js `GuildMember`
 * instances and the raw `APIInteractionGuildMember` payload. Keeping this
 * interface small makes the permission check trivial to unit test.
 */
export interface AdminMemberLike {
  roles: { cache: AdminRoleCache } | string[];
  permissions: { has(permission: bigint): boolean } | string | bigint;
}

/** Returns true when the member holds the Administrator permission bit. */
function hasAdministrator(member: AdminMemberLike): boolean {
  const required = PermissionFlagsBits.Administrator;
  const permissions = member.permissions;

  if (typeof permissions === 'bigint') {
    return (permissions & required) === required;
  }
  if (typeof permissions === 'string') {
    try {
      return (BigInt(permissions) & required) === required;
    } catch {
      return false;
    }
  }
  return permissions.has(required);
}

/**
 * Checks whether a guild member is allowed to run admin commands.
 * Passing either the configured admin role or the Discord Administrator
 * permission is sufficient.
 */
export function hasAdminRole(
  member: AdminMemberLike | null | undefined,
  adminRoleId: string,
): boolean {
  if (!member) {
    return false;
  }

  const roles = member.roles;
  const hasRole = Array.isArray(roles)
    ? roles.includes(adminRoleId)
    : roles.cache.has(adminRoleId);

  return hasRole || hasAdministrator(member);
}
