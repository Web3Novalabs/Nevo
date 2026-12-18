export interface FormData {
  title: string;
  description: string;
  category: string;
  goalAmount: string;
  duration: number;
  imageUrl: string;
  tags: string;
}

export interface FormErrors {
  title?: string;
  description?: string;
  category?: string;
  goalAmount?: string;
  duration?: string;
  imageUrl?: string;
  tags?: string;
  submit?: string;
}

/**
 * Input limits enforced by the Soroban contract (issue #1814). Mirrors
 * `MAX_TITLE_LENGTH`, `MAX_DESCRIPTION_LENGTH` and `MAX_APPLICATION_DATA_LENGTH`
 * in `nevo_contract/contracts/hello-world/src/lib.rs` and the limits in
 * `nevo_server/src/common/pool-limits.ts`. The contract measures strings in
 * UTF-8 bytes. The same values are readable on-chain through
 * `get_max_title_length`, `get_max_description_length` and
 * `get_max_application_data_length`.
 */
export const POOL_LIMITS = {
  TITLE_MAX_BYTES: 256,
  DESCRIPTION_MAX_BYTES: 500,
  APPLICATION_DATA_MAX_BYTES: 1024,
} as const;

/** Stroops per XLM; the contract takes the goal in stroops. */
const STROOPS_PER_XLM = 10_000_000;

/** `i128::MAX`, the largest goal the contract can store. */
const I128_MAX = 2 ** 127;

/** Length of `value` in UTF-8 bytes, which is how the contract counts it. */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) as number;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * Validate the free-form payload sent with `apply_to_pool`.
 * Returns an error message string if invalid, or undefined if valid.
 */
export function validateApplicationData(data: string): string | undefined {
  if (utf8ByteLength(data) > POOL_LIMITS.APPLICATION_DATA_MAX_BYTES) {
    return `Application is too long (max ${POOL_LIMITS.APPLICATION_DATA_MAX_BYTES} bytes).`;
  }
  return undefined;
}

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
export const SUPPORTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Validate an image file for banner upload.
 * Returns an error message string if invalid, or undefined if valid.
 */
export function validateImageFile(file: File): string | undefined {
  if (!SUPPORTED_IMAGE_TYPES.includes(file.type)) {
    return 'Unsupported format. Use JPG, PNG, or WebP.';
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return 'Image is too large. Max size is 5MB.';
  }
  return undefined;
}

/** Shared validation — single source of truth for all form field rules. */
export function validateFormData(form: FormData): FormErrors {
  const errs: FormErrors = {};
  if (!form.title.trim()) errs.title = 'Title is required.';
  else if (form.title.trim().length < 5)
    errs.title = 'Title must be at least 5 characters.';
  else if (utf8ByteLength(form.title.trim()) > POOL_LIMITS.TITLE_MAX_BYTES)
    errs.title = `Title must be at most ${POOL_LIMITS.TITLE_MAX_BYTES} bytes.`;
  if (!form.description.trim()) errs.description = 'Description is required.';
  else if (form.description.trim().length < 20)
    errs.description = 'Description must be at least 20 characters.';
  else if (
    utf8ByteLength(form.description.trim()) > POOL_LIMITS.DESCRIPTION_MAX_BYTES
  )
    errs.description = `Description must be at most ${POOL_LIMITS.DESCRIPTION_MAX_BYTES} bytes.`;
  if (!form.category) errs.category = 'Please select a category.';
  const goal = parseFloat(form.goalAmount);
  if (!form.goalAmount) errs.goalAmount = 'Goal amount is required.';
  else if (!Number.isFinite(goal) || goal <= 0)
    errs.goalAmount = 'Enter a valid amount greater than 0.';
  else if (goal * STROOPS_PER_XLM >= I128_MAX)
    errs.goalAmount = 'Goal amount is too large.';
  if (!form.duration) errs.duration = 'Please select a duration.';

  // Optional banner image URL — validate format if provided
  const url = form.imageUrl.trim();
  if (url && !/^https?:\/\//i.test(url)) {
    errs.imageUrl = 'Enter a valid URL starting with http:// or https://';
  } else if (url.length > 2048) {
    errs.imageUrl = 'URL is too long (max 2048 characters).';
  }

  // Optional tags — validate format if provided
  const rawTags = form.tags.trim();
  if (rawTags) {
    const tags = rawTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (tags.length === 0) {
      errs.tags = 'Enter at least one tag or leave empty.';
    } else if (tags.length > 10) {
      errs.tags = 'Maximum of 10 tags allowed.';
    } else {
      const tooLong = tags.find((t) => t.length > 30);
      if (tooLong) errs.tags = 'Each tag must be 30 characters or fewer.';
    }
  }

  return errs;
}
