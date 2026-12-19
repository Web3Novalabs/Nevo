import { IsNotEmpty, IsString, Matches } from 'class-validator';
import { STELLAR_PUBLIC_KEY } from '../../common/stellar-public-key.js';
import { AUTH_SIGNATURE } from '../signature-format.js';

/**
 * Body of `POST /auth/verify`: the wallet's answer to the challenge issued by
 * `GET /auth/challenge`.
 *
 * This is a class rather than an interface on purpose — the global
 * ValidationPipe (`whitelist`/`forbidNonWhitelisted`/`transform`) reads the
 * runtime metatype, so an interface here would be erased at runtime and the
 * body would go entirely unvalidated.
 */
export class VerifyAuthDto {
  /** Stellar public key (G...) of the wallet signing in. */
  @IsString()
  @IsNotEmpty()
  @Matches(STELLAR_PUBLIC_KEY, {
    message: 'publicKey must be a valid Stellar public key (G...)',
  })
  publicKey: string;

  /**
   * Base64 SEP-53 signature of `message` (what wallets return), or a hex
   * signature over the raw message bytes (legacy, for scripted clients).
   */
  @IsString()
  @IsNotEmpty()
  @Matches(AUTH_SIGNATURE, {
    message:
      'signature must be a 64-byte signature encoded as base64 (SEP-53) or hex',
  })
  signature: string;

  /** The nonce previously returned by `GET /auth/challenge`. */
  @IsString()
  @IsNotEmpty()
  message: string;
}
