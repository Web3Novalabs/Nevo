import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * Input limits enforced by the Soroban contract (issue #1814). They are
 * mirrored here so the API rejects a payload before it can reach a transaction
 * the contract would revert.
 *
 * Keep in sync with `nevo_contract/contracts/hello-world/src/lib.rs`
 * (`MAX_TITLE_LENGTH`, `MAX_DESCRIPTION_LENGTH`, `MAX_APPLICATION_DATA_LENGTH`)
 * and with `nevo_frontend/lib/pool-creation-validation.ts`. The contract
 * exposes them at runtime as `get_max_title_length`,
 * `get_max_description_length` and `get_max_application_data_length`.
 */
export const POOL_LIMITS = {
  /** `MAX_TITLE_LENGTH`, in bytes. */
  TITLE_MAX_BYTES: 256,
  /** `MAX_DESCRIPTION_LENGTH`, in bytes. */
  DESCRIPTION_MAX_BYTES: 500,
  /** `MAX_APPLICATION_DATA_LENGTH`, in bytes. */
  APPLICATION_DATA_MAX_BYTES: 1024,
} as const;

/** Largest value of the contract's `i128` amounts. */
export const I128_MAX = (1n << 127n) - 1n;

/**
 * The contract measures strings in UTF-8 bytes, so `@MaxLength` (UTF-16 code
 * units) would let a multi-byte title through that the contract rejects.
 */
export function MaxByteLength(max: number, options?: ValidationOptions) {
  return (target: object, propertyName: string) => {
    registerDecorator({
      name: 'maxByteLength',
      target: target.constructor,
      propertyName,
      constraints: [max],
      options: {
        message: `$property must be at most ${max} bytes (UTF-8)`,
        ...options,
      },
      validator: {
        validate(value: unknown) {
          return (
            typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= max
          );
        },
      },
    });
  };
}

/** A decimal integer string that fits the contract's `i128` (and is > 0). */
export function IsPositiveI128String(options?: ValidationOptions) {
  return (target: object, propertyName: string) => {
    registerDecorator({
      name: 'isPositiveI128String',
      target: target.constructor,
      propertyName,
      options: {
        message: `$property must be a positive integer no larger than ${I128_MAX}`,
        ...options,
      },
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) {
            return false;
          }
          return BigInt(value) <= I128_MAX;
        },
      },
    });
  };
}
