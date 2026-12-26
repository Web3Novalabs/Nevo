import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { UsersService } from '../users/users.service';
import { User } from '../users/user.entity';
import { NonceService } from './nonce.service';
import { VerifyAuthDto } from './dto/verify-auth.dto';
import {
  RAW_HEX_SIGNATURE,
  SEP53_BASE64_SIGNATURE,
  SEP53_PREFIX,
} from './signature-format';

export interface AuthResult {
  accessToken: string;
  user: User;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly nonceService: NonceService,
  ) {}

  async verify(dto: VerifyAuthDto): Promise<AuthResult> {
    if (!this.verifySignature(dto.publicKey, dto.signature, dto.message)) {
      throw new UnauthorizedException('Invalid signature');
    }

    // Claims the nonce only if it was issued to this same public key, so a
    // challenge requested for one wallet cannot log in another.
    if (!(await this.nonceService.consumeNonce(dto.message, dto.publicKey))) {
      throw new UnauthorizedException('Invalid or expired nonce');
    }

    const user = await this.usersService.findOrCreate(dto.publicKey);
    const accessToken = this.jwtService.sign({
      sub: user.id,
      publicKey: user.publicKey,
      tokenVersion: user.tokenVersion,
    });

    return { accessToken, user };
  }

  async logout(publicKey: string): Promise<void> {
    const user = await this.usersService.findByPublicKey(publicKey);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    await this.usersService.incrementTokenVersion(user.publicKey);
  }

  /**
   * The encoding selects the scheme; a signature is never tried against both:
   * - base64: SEP-53, over sha256("Stellar Signed Message:\n" + message). This
   *   is what wallets such as Freighter return from `signMessage`.
   * - hex: legacy, over the raw message bytes. Kept for scripted clients that
   *   sign with a local keypair.
   */
  private verifySignature(
    publicKey: string,
    signature: string,
    message: string,
  ): boolean {
    try {
      const keypair = Keypair.fromPublicKey(publicKey);

      if (SEP53_BASE64_SIGNATURE.test(signature)) {
        const digest = createHash('sha256')
          .update(SEP53_PREFIX + message, 'utf8')
          .digest();
        return keypair.verify(digest, Buffer.from(signature, 'base64'));
      }

      if (RAW_HEX_SIGNATURE.test(signature)) {
        return keypair.verify(
          Buffer.from(message),
          Buffer.from(signature, 'hex'),
        );
      }

      return false;
    } catch {
      return false;
    }
  }
}
