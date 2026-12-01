import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { DomainException } from '../../common';
import { UserSessionLookup } from '../../users/user-session-lookup.service';
import { JwtPayload } from '../interfaces/jwt-payload.interface';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly sessions: UserSessionLookup,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_ACCESS_SECRET')!,
    });
  }

  async validate(payload: JwtPayload) {
    const current = await this.sessions.findActive(payload.sub);
    if (
      !current ||
      current.deletedAt !== null ||
      current.email !== payload.email ||
      current.tokenVersion !== payload.tv
    ) {
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_INVALID',
        'Session is no longer valid. Please sign in again.',
      );
    }

    return {
      id: current.id,
      email: current.email,
      role: payload.role,
    };
  }
}
