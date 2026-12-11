import { effectivePermissions, type Permission, type Scope } from '@go-track/auth';
import type { Schema } from '@go-track/contracts';
import { Controller, Get, Inject } from '@nestjs/common';
import { CurrentUser, type Principal } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { UsersService } from './users.service.js';

@Controller('me')
export class MeController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  @Operation('getMe')
  async me(@CurrentUser() principal: Principal): Promise<Schema<'User'>> {
    return (await this.users.get(principal.id)).user;
  }

  @Get('permissions')
  @Operation('getMyPermissions')
  permissions(@CurrentUser() principal: Principal): Schema<'MyPermissions'> {
    return {
      roles: principal.roles,
      permissions: toGrants(effectivePermissions(principal.roles)),
    };
  }
}

export function toGrants(grants: Partial<Record<Permission, Scope>>): Schema<'PermissionGrant'>[] {
  return Object.entries(grants).map(([permission, scope]) => ({
    permission: permission as Permission,
    scope: scope as Scope,
  }));
}
