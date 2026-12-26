import { z } from 'zod';
import { youtubeIdFrom } from './youtube.js';

export const idSchema = z.string().uuid();

const title = z.string().trim().min(3, 'Give the video a title of at least 3 characters').max(120, 'Keep the title to 120 characters');
const description = z.string().trim().max(500, 'Keep the description to 500 characters').transform((v) => v || null);
const url = z.string().trim().min(1, 'Paste the YouTube link')
  .refine((v) => youtubeIdFrom(v) !== null, 'Paste the link to a single YouTube video (youtube.com/watch?v=… or youtu.be/…)');
const status = z.enum(['draft', 'published']);
const sortOrder = z.number().int().min(0).max(9999);

export const createResourceSchema = z.strictObject({ title, url, description: description.optional(), status: status.default('published'), sortOrder: sortOrder.default(0), courseId: idSchema.nullable().optional() });
export const updateResourceSchema = z.strictObject({ title: title.optional(), url: url.optional(), description: description.optional(), status: status.optional(), sortOrder: sortOrder.optional(), courseId: idSchema.nullable().optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;

const courseText = z.string().trim().max(500).transform((v) => v || null);
export const createCourseSchema = z.strictObject({
  title: z.string().trim().min(3, 'Give the course a title of at least 3 characters').max(100),
  description: courseText.optional(), level: z.enum(LEVELS), status: status.default('published'), sortOrder: sortOrder.default(0),
});
export const updateCourseSchema = z.strictObject({
  title: z.string().trim().min(3).max(100).optional(), description: courseText.optional(), level: z.enum(LEVELS).optional(), status: status.optional(), sortOrder: sortOrder.optional(),
}).refine((v) => Object.keys(v).length > 0, 'Nothing to change');
const INTERESTS = ['resources', 'instructor', 'both'] as const;
export const trainingRequestSchema = z.strictObject({
  name: z.string().trim().min(2, 'Enter your name').max(100),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address')),
  phone: z.string().trim().regex(/^[0-9+()\-\s]{7,30}$/, 'Enter a valid phone number, or leave it empty').optional().or(z.literal('').transform(() => undefined)),
  level: z.enum(LEVELS),
  interest: z.enum(INTERESTS),
  message: z.string().trim().max(1000, 'Keep the message to 1000 characters').optional(),
  /** Honeypot: a field people never see. Anything typed here means a script filled the form in. */
  website: z.string().max(200).optional(),
});

const page = { limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(100_000).default(0) };
export const adminResourceListSchema = z.strictObject({ ...page, status: status.optional() });
export const adminTrainingListSchema = z.strictObject({ ...page, status: z.enum(['new', 'contacted', 'closed']).optional() });
export const updateTrainingSchema = z.strictObject({ status: z.enum(['new', 'contacted', 'closed']) });
