import { z } from "zod";
import { supportedLanguageSchema } from "./workspace";

export const updateProfileSettingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters")
    .optional(),
  preferredLanguage: supportedLanguageSchema.optional(),
  retentionDaysAudio: z
    .number()
    .int()
    .min(1, "Retention must be at least 1 day")
    .max(365, "Retention cannot exceed 365 days")
    .nullable()
    .optional(),
});

export type UpdateProfileSettingsInput = z.infer<typeof updateProfileSettingsSchema>;
