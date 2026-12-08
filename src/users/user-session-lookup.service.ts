import { Injectable } from '@nestjs/common';
import { Role } from '../generated/prisma/client';
import { PrismaService } from '../prisma';

export interface ActiveSessionUser {
  id: string;
  email: string;
  role: Role;
  deletedAt: Date | null;
  tokenVersion: number;
}

/**
 * DB seam for the per-request session check done by JwtStrategy.
 * Lives in UsersModule so AuthModule can consume it via its existing import.
 */
@Injectable()
export class UserSessionLookup {
  constructor(private readonly prisma: PrismaService) {}

  findActive(sub: string): Promise<ActiveSessionUser | null> {
    return this.prisma.user.findUnique({
      where: { id: sub },
      select: {
        id: true,
        email: true,
        role: true,
        deletedAt: true,
        tokenVersion: true,
      },
    });
  }
}
