import { z } from 'zod'
import { CHARACTERISTICS, LANGUAGES, MAX_GRADE, SUBJECTS } from '../data/catalog.js'
import { recordReference } from './publicIds.js'
import { hhmm as hhmmRule, optionalText } from './validators.js'

const hhmm = hhmmRule()

// What the wizard and the chatbot both collect. Only subject + level are mandatory (FR 2.x).
export const criteriaSchema = z.object({
  childId: recordReference('Child').optional().nullable(),
  subject: z.enum(SUBJECTS, { message: 'Subject is required' }),
  level: z.enum(['KINDERGARTEN', 'PRIMARY', 'SECONDARY'], { message: 'Education level is required' }),
  grade: z.number().int().min(1, 'Choose a grade').optional().nullable(),
  // Duplicates are dropped so a day cannot be counted twice in the availability score
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]).transform((d) => [...new Set(d)]),
  timeStart: hhmm.optional().nullable(),
  timeEnd: hhmm.optional().nullable(),
  mode: z.enum(['ONLINE', 'PHYSICAL', 'EITHER']).default('EITHER'),
  location: z.string().trim().max(100).optional().nullable(),
  maxDistance: z.number().positive().max(30).optional().nullable(),
  budgetMin: z.number().min(0).max(1000, 'Budget cannot be more than RM1000').optional().nullable(),
  budgetMax: z.number().min(0).max(1000, 'Budget cannot be more than RM1000').optional().nullable(),
  gender: z.enum(['MALE', 'FEMALE', 'ANY']).default('ANY'),
  language: z.enum(LANGUAGES, { message: 'Choose a language from the list' }).optional().nullable(), // the language the lesson should be taught in
  characteristics: z.array(z.enum(CHARACTERISTICS)).max(CHARACTERISTICS.length).default([]),
  notes: optionalText(200, 'Notes'),
})
  // Rules between fields, each reported on the field the parent has to change
  .refine((c) => !c.grade || c.grade <= MAX_GRADE[c.level], { message: 'That grade does not exist for the chosen level', path: ['grade'] })
  .refine((c) => !(c.timeStart && c.timeEnd) || c.timeStart < c.timeEnd, { message: 'The end time must be after the start time', path: ['timeEnd'] })
  .refine((c) => c.budgetMin == null || c.budgetMax == null || c.budgetMin <= c.budgetMax, { message: 'The minimum budget cannot be more than the maximum', path: ['budgetMax'] })
