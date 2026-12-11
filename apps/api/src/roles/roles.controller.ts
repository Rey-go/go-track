import { ROLE_KEYS, ROLES } from '@go-track/auth';
import type { Schema } from '@go-track/contracts';
import { Controller, Get } from '@nestjs/common';
import { Operation } from '../common/contract.js';
import { toGrants } from '../users/me.controller.js';

@Controller('roles')
export class RolesController {
  @Get()
  @Operation('listRoles')
  list(): { data: Schema<'Role'>[] } {
    return {
      data: ROLE_KEYS.map((key) => {
        const role = ROLES[key];
        return {
          key,
          name: role.name,
          description: role.description,
          external: role.external,
          permissions: toGrants(role.grants),
        };
      }),
    };
  }
}
