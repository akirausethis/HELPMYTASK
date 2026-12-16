import { z } from "zod";
import { supportedLanguageSchema } from "./workspace";
import { sourceRefSchema } from "./document";

export const paperSizeSchema = z.enum(["double_folio", "folio_f4", "a4"]);
export const folioLayoutSchema = z.enum(["double_folio_folded", "single_sheet"]);
export const handwritingSizeSchema = z.enum(["small", "medium", "large"]);
export const lineSpacingSchema = z.enum(["tight", "normal", "wide"]);
export const writingDensitySchema = z.enum(["compact", "balanced", "spacious"]);
export const academicToneSchema = z.enum(["formal", "analytical", "explanatory"]);
export const explanationDepthSchema = z.enum(["concise", "balanced", "thorough"]);
export const citationStyleSchema = z.enum([
  "apa",
  "ieee",
  "chicago",
  "inline_page",
]);

export const marginsSchema = z.object({
  top: z.number().min(0.5).max(6).default(2.5),
  bottom: z.number().min(0.5).max(6).default(2.0),
  left: z.number().min(0.5).max(6).default(2.5),
  right: z.number().min(0.5).max(6).default(1.5),
});

export const createAssignmentSchema = z
  .object({
    workspaceId: z.string().uuid(),
    title: z.string().trim().min(3).max(200),
    documentIds: z.array(z.string().uuid()).min(1).max(20),
    language: supportedLanguageSchema.default("id"),
    minPages: z.number().min(0.5).max(30).default(2),
    maxPages: z.number().min(0.5).max(30).default(4),
    paperSize: paperSizeSchema.default("double_folio"),
    folioLayout: folioLayoutSchema.default("double_folio_folded"),
    isDoubleSided: z.boolean().default(true),
    margins: marginsSchema.default({ top: 2.5, bottom: 2.0, left: 2.5, right: 1.5 }),
    handwritingSize: handwritingSizeSchema.default("medium"),
    lineSpacing: lineSpacingSchema.default("normal"),
    writingDensity: writingDensitySchema.default("balanced"),
    customWordsPerLine: z.number().min(3).max(25).optional(),
    customLinesPerPage: z.number().int().min(10).max(60).optional(),
    academicTone: academicToneSchema.default("formal"),
    explanationDepth: explanationDepthSchema.default("thorough"),
    requiredSections: z
      .array(z.string().trim().min(1).max(100))
      .min(1)
      .max(12)
      .default([
        "Pendahuluan",
        "Landasan Teori",
        "Pembahasan & Analisis",
        "Kesimpulan",
      ]),
    citationStyle: citationStyleSchema.default("apa"),
    lecturerRequirements: z.string().trim().max(2000).optional().default(""),
  })
  .refine((v) => v.maxPages >= v.minPages, {
    message: "maxPages must be greater than or equal to minPages",
  });

export const assignmentSectionSchema = z.object({
  id: z.string(),
  heading: z.string().min(1),
  paragraphs: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      sourceRefs: z.array(sourceRefSchema).default([]),
    })
  ),
});

export const assignmentReferenceSchema = z.object({
  id: z.string(),
  documentId: z.string().uuid().nullable().optional(),
  citationText: z.string().min(3),
  sourcePages: z.array(z.number().int().min(1)).default([]),
});

export const generatedAssignmentOutputSchema = z.object({
  sections: z.array(assignmentSectionSchema).min(1),
  references: z.array(assignmentReferenceSchema),
  contentGaps: z.array(z.string()),
});

export const assignmentPatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save-draft"),
    assignmentId: z.string().uuid(),
    sections: z.array(assignmentSectionSchema),
    references: z.array(assignmentReferenceSchema),
  }),
  z.object({
    action: z.literal("update-config"),
    assignmentId: z.string().uuid(),
    minPages: z.number().min(0.5).max(30).optional(),
    maxPages: z.number().min(0.5).max(30).optional(),
    paperSize: paperSizeSchema.optional(),
    folioLayout: folioLayoutSchema.optional(),
    isDoubleSided: z.boolean().optional(),
    margins: marginsSchema.optional(),
    handwritingSize: handwritingSizeSchema.optional(),
    lineSpacing: lineSpacingSchema.optional(),
    writingDensity: writingDensitySchema.optional(),
    customWordsPerLine: z.number().min(3).max(25).nullable().optional(),
  }),
  z.object({
    action: z.literal("section-ai"),
    assignmentId: z.string().uuid(),
    sectionId: z.string(),
    operation: z.enum(["expand", "shorten", "regenerate"]),
    instruction: z.string().trim().max(600).optional(),
  }),
]);
