import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  real,
  uuid,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { languageEnum } from "./enums";
import { users } from "./auth";
import { workspaces } from "./documents";
import { generatedContents } from "./generation";

export const assignments = pgTable(
  "assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    generatedContentId: uuid("generated_content_id").references(
      () => generatedContents.id,
      { onDelete: "set null" }
    ),
    title: text("title").notNull(),
    language: languageEnum("language").notNull().default("id"),
    minPages: real("min_pages").notNull().default(2),
    maxPages: real("max_pages").notNull().default(4),
    paperSize: text("paper_size").notNull().default("double_folio"),
    folioLayout: text("folio_layout").notNull().default("double_folio_folded"),
    isDoubleSided: boolean("is_double_sided").notNull().default(true),
    marginsJson: jsonb("margins_json").$type<Record<string, number>>().notNull(),
    handwritingSize: text("handwriting_size").notNull().default("medium"),
    lineSpacing: text("line_spacing").notNull().default("normal"),
    writingDensity: text("writing_density").notNull().default("balanced"),
    academicTone: text("academic_tone").notNull().default("formal"),
    explanationDepth: text("explanation_depth").notNull().default("thorough"),
    requiredSectionsJson: jsonb("required_sections_json")
      .$type<string[]>()
      .notNull(),
    citationStyle: text("citation_style").notNull().default("apa"),
    lecturerRequirements: text("lecturer_requirements"),
    estimationConfigJson: jsonb("estimation_config_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("assignments_ws_created_idx").on(table.workspaceId, table.createdAt),
  ]
);

export const assignmentDrafts = pgTable(
  "assignment_drafts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => assignments.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    sectionsJson: jsonb("sections_json").$type<unknown[]>().notNull(),
    referencesJson: jsonb("references_json").$type<unknown[]>().notNull(),
    wordCount: integer("word_count").notNull().default(0),
    estimatedWordsPerPage: real("estimated_words_per_page").notNull().default(180),
    estimatedPages: real("estimated_pages").notNull().default(0),
    remainingWordsNeeded: integer("remaining_words_needed").notNull().default(0),
    isCurrent: boolean("is_current").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("assignment_drafts_assignment_version_unique_idx").on(
      table.assignmentId,
      table.version
    ),
  ]
);

export const assignmentRevisions = pgTable(
  "assignment_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    assignmentDraftId: uuid("assignment_draft_id")
      .notNull()
      .references(() => assignmentDrafts.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    actionType: text("action_type").notNull(),
    diffSummary: text("diff_summary"),
    snapshotJson: jsonb("snapshot_json").$type<Record<string, unknown>>().notNull(),
    estimatedPages: real("estimated_pages").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("assignment_revisions_draft_rev_unique_idx").on(
      table.assignmentDraftId,
      table.revisionNumber
    ),
  ]
);
