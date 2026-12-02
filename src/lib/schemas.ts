import { z } from 'zod';
import {
  ISSUE_CATEGORY_VALUES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  MAX_ADDRESS_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_NOTE_LENGTH,
} from '@/lib/issue-values';

/**
 * What the server accepts. Every report and every staff edit is checked
 * against these on the server, whatever the browser already checked.
 */

/** A form field as text. Anything else (a missing field, an uploaded file) reads as empty. */
function textField(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A coordinate from a form field: a number in range, or null when the field is empty. */
function coordinateField(limit: number, message: string) {
  return z.preprocess(
    (value) => textField(value).trim(),
    z
      .string()
      .max(24, message)
      .refine((text) => text === '' || (Number.isFinite(Number(text)) && Math.abs(Number(text)) <= limit), {
        message,
      })
      .transform((text) => (text === '' ? null : Number(text)))
  );
}

export const issueSchema = z.object({
  description: z.preprocess(
    textField,
    z
      .string()
      .trim()
      .min(10, 'Please provide a more detailed description.')
      .max(MAX_DESCRIPTION_LENGTH, `Please keep the description under ${MAX_DESCRIPTION_LENGTH} characters.`)
  ),
  category: z.preprocess(
    textField,
    z.enum(ISSUE_CATEGORY_VALUES, {
      errorMap: () => ({ message: 'Please select a category.' }),
    })
  ),
  address: z.preprocess(
    textField,
    z
      .string()
      .trim()
      .min(1, 'Address is required.')
      .max(MAX_ADDRESS_LENGTH, `Please keep the address under ${MAX_ADDRESS_LENGTH} characters.`)
  ),
  lat: coordinateField(90, 'Latitude must be between -90 and 90.'),
  lng: coordinateField(180, 'Longitude must be between -180 and 180.'),
});

export type IssueInput = z.infer<typeof issueSchema>;

/** Report ids are made by the server and are always UUIDs. */
export const issueIdSchema = z.string().uuid();

export const statusUpdateSchema = z.object({
  id: issueIdSchema,
  status: z.enum(ISSUE_STATUSES),
});

export const issueDetailsSchema = z.object({
  id: issueIdSchema,
  status: z.enum(ISSUE_STATUSES),
  priority: z.enum(ISSUE_PRIORITIES),
  reason: z.string().trim().min(3, 'Add a short internal note.').max(MAX_NOTE_LENGTH, 'Keep the note short.'),
  address: z.string().trim().min(3, 'Address is required.').max(MAX_ADDRESS_LENGTH, 'The address is too long.'),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});
