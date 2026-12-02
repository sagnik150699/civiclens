'use server';

import { keepAlive, readEnv } from '@/lib/cf-env';
import { GuardError, describeError, guardError } from '@/lib/errors';
import { TURNSTILE_FIELD, requireHuman, subjectFor } from '@/lib/human-check';
import {
  MAX_PHOTO_BYTES,
  acceptablePhotoType,
  photoKeyFor,
  removePhoto,
  savePhoto,
  type PhotoType,
} from '@/lib/photos';
import { isRateLimited } from '@/lib/rate-limit';
import { getRequestContext } from '@/lib/request-context';
import { issueSchema } from '@/lib/schemas';
import { dayPeriod, giveBack, hasRoomFor, insertIssue, takeCount } from '@/lib/store';

export type IssueFormState = {
  success: boolean;
  message: string;
  errors?: Record<string, string[]>;
};

/** Report attempts one visitor may make per minute, per Worker instance. */
const DEFAULT_BURST_PER_MINUTE = 10;
/** Reports one visitor may send per day, and all visitors together. */
const REPORTS_PER_VISITOR_PER_DAY = 5;
const REPORTS_PER_DAY = 200;

const PHOTO_TOO_LARGE = 'Max file size is 5MB.';
const PHOTO_NOT_SUPPORTED = 'Only .jpg, .jpeg, .png and .webp photos are supported.';

function burstPerMinute(): number {
  const configured = Number(readEnv('BURST_LIMIT_PER_MINUTE'));
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_BURST_PER_MINUTE;
}

/** The uploaded photo, if the form carried one. An empty file field counts as none. */
function photoField(value: FormDataEntryValue | null): File | null {
  return value instanceof File && value.size > 0 ? value : null;
}

async function receiveReport(formData: FormData): Promise<IssueFormState> {
  try {
    const context = await getRequestContext();
    if (!context) throw guardError('unavailable');

    // Limits are counted per visitor: one address, or the /64 of an IPv6 one.
    if (isRateLimited(`report:${context.scope}`, burstPerMinute())) throw guardError('rate_limited');

    const fields = issueSchema.safeParse({
      description: formData.get('description'),
      category: formData.get('category'),
      address: formData.get('address'),
      lat: formData.get('lat'),
      lng: formData.get('lng'),
    });
    const errors: Record<string, string[]> = fields.success ? {} : fields.error.flatten().fieldErrors;

    // The photo is judged by its own bytes, never by the name or type sent with it.
    const photo = photoField(formData.get('photo'));
    let photoBytes: Uint8Array | null = null;
    let photoType: PhotoType | null = null;
    if (photo) {
      if (photo.size > MAX_PHOTO_BYTES) {
        errors.photo = [PHOTO_TOO_LARGE];
      } else {
        photoBytes = new Uint8Array(await photo.arrayBuffer());
        photoType = acceptablePhotoType(photoBytes);
        if (!photoType) errors.photo = [PHOTO_NOT_SUPPORTED];
      }
    }

    if (!fields.success || Object.keys(errors).length > 0) {
      return { success: false, message: 'Validation failed. Please check your inputs.', errors };
    }

    await requireHuman(formData.get(TURNSTILE_FIELD), context.ip, 'report');

    const subject = await subjectFor(context.scope);
    const today = dayPeriod();
    if (!(await takeCount(today, 'report', subject, REPORTS_PER_VISITOR_PER_DAY))) {
      throw guardError('daily_limit');
    }
    // A report turned away because the demo is full was not the visitor's
    // doing: it does not use up one of their own reports for the day.
    const demoFull = async () => {
      await giveBack(today, 'report', subject);
      return guardError('demo_full');
    };
    if (!(await takeCount(today, 'report-all', 'all', REPORTS_PER_DAY))) throw await demoFull();
    if (!(await hasRoomFor(photoBytes?.length ?? 0))) throw await demoFull();

    const id = crypto.randomUUID();
    const { description, category, address, lat, lng } = fields.data;
    // A map pin needs both numbers; with one missing the report has no pin.
    const hasPin = lat !== null && lng !== null;

    let photoKey: string | null = null;
    let photoLost = false;
    if (photoBytes && photoType) {
      const key = photoKeyFor(id, photoType);
      try {
        await savePhoto(key, photoBytes, photoType);
        photoKey = key;
      } catch (error) {
        // The report is worth more than its photo: it is still stored.
        console.error('A report photo could not be stored:', describeError(error));
        photoLost = true;
      }
    }

    let stored: boolean;
    try {
      stored = await insertIssue({
        id,
        createdAt: Date.now(),
        category,
        description,
        address,
        lat: hasPin ? lat : 0,
        lng: hasPin ? lng : 0,
        photoKey,
        photoType: photoKey ? photoType : null,
        photoBytes: photoKey && photoBytes ? photoBytes.length : 0,
      });
    } catch (error) {
      if (photoKey) await removePhoto(photoKey);
      throw error;
    }
    if (!stored) {
      if (photoKey) await removePhoto(photoKey);
      throw await demoFull();
    }

    return {
      success: true,
      message: photoLost
        ? 'Issue reported, but the photo could not be stored. Our team will review your report shortly.'
        : 'Issue reported successfully! Our team will review it shortly.',
    };
  } catch (error) {
    if (error instanceof GuardError) return { success: false, message: error.message };
    // Log the error's own text only. A report can hold a person's words and photo.
    console.error('Error in action submitIssue:', describeError(error));
    return { success: false, message: 'The report could not be sent. Please try again in a few minutes.' };
  }
}

/**
 * Receives one report from the public form. Never throws, whatever a caller
 * sends: the result always says what happened in plain words.
 */
export async function submitIssue(_previous: IssueFormState, formData: FormData): Promise<IssueFormState> {
  const work = receiveReport(formData);
  // A report that has started is finished even if the visitor closes the page
  // meanwhile, so a stored photo is never left without its report.
  keepAlive(work);
  return work;
}
