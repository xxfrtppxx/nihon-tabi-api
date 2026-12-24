import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  private async issueTokens(userId: string, email: string, sessionId: string) {
    const accessToken = await this.jwt.signAsync(
      { sub: userId, email, sid: sessionId },
      {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: (process.env.JWT_ACCESS_EXPIRES_IN ?? '15m') as any,
      },
    );
    // jti keeps two tokens signed within the same second from being identical.
    const refreshToken = await this.jwt.signAsync(
      { sub: userId, email, sid: sessionId, jti: randomUUID() },
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN ?? '30d') as any,
      },
    );
    const { exp } = this.jwt.decode(refreshToken) as { exp: number };
    return { accessToken, refreshToken, expiresAt: new Date(exp * 1000) };
  }

  // Not bcrypt: it only reads the first 72 bytes, which all of a user's JWTs
  // share. A signed token is high-entropy, so a fast hash is enough.
  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private async createSession(userId: string, email: string) {
    await this.prisma.session.deleteMany({
      where: { userId, expiresAt: { lt: new Date() } },
    });
    const id = randomUUID();
    const { accessToken, refreshToken, expiresAt } = await this.issueTokens(
      userId,
      email,
      id,
    );
    await this.prisma.session.create({
      data: { id, userId, tokenHash: this.hashToken(refreshToken), expiresAt },
    });
    return { accessToken, refreshToken };
  }

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException('Email already registered');
    }
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        displayName: dto.displayName,
      },
    });
    const tokens = await this.createSession(user.id, user.email);
    return { user: this.toPublicUser(user), ...tokens };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const tokens = await this.createSession(user.id, user.email);
    return { user: this.toPublicUser(user), ...tokens };
  }

  async refresh(refreshToken: string) {
    let payload: { sub: string; email: string; sid: string };
    try {
      payload = await this.jwt.verifyAsync(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const tokens = await this.issueTokens(payload.sub, payload.email, payload.sid);
    // Matching on the old hash in the same statement that replaces it means a
    // token can be redeemed only once, even by concurrent requests.
    const { count } = await this.prisma.session.updateMany({
      where: { id: payload.sid, tokenHash: this.hashToken(refreshToken) },
      data: {
        tokenHash: this.hashToken(tokens.refreshToken),
        expiresAt: tokens.expiresAt,
      },
    });
    if (count === 0) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async logout(sessionId: string) {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
    return { success: true };
  }

  private toPublicUser(user: {
    id: string;
    email: string;
    displayName: string;
    avatarUrl: string | null;
  }) {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
  }
}
