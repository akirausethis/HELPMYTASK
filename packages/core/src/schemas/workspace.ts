import { z } from "zod";

export const supportedLanguageSchema = z.enum(["en", "id"]);
export type SupportedLanguage = z.infer<typeof supportedLanguageSchema>;

export const createWorkspaceSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, "Workspace title must be at least 2 characters")
    .max(100, "Workspace title must be at most 100 characters"),
  description: z
    .string()
    .trim()
    .max(500, "Description must be at most 500 characters")
    .optional()
    .default(""),
  defaultLanguage: supportedLanguageSchema.default("en"),
});

export const updateWorkspaceSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, "Workspace title must be at least 2 characters")
      .max(100, "Workspace title must be at most 100 characters")
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, "Description must be at most 500 characters")
      .optional(),
    defaultLanguage: supportedLanguageSchema.optional(),
    archived: z.boolean().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: "At least one field must be provided for update",
  });

export const listWorkspacesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
  search: z.string().trim().max(100).optional(),
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const workspaceDtoSchema = z.object({
  id: z.string().uuid(),
  ownerId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  defaultLanguage: supportedLanguageSchema,
  role: z.enum(["owner", "editor", "viewer"]),
  documentCount: z.number().int().nonnegative(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;
export type WorkspaceDto = z.infer<typeof workspaceDtoSchema>;
