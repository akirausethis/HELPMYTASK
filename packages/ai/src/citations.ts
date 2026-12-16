import type { SharedKnowledgeRepresentation } from "@helpmytask/core";

export interface DocumentPageBounds {
  documentId: string;
  pageCount: number;
}

export interface SourceRef {
  documentId: string;
  pageNumber: number;
}

export function filterValidSourceRefs(
  refs: SourceRef[],
  boundsMap: Map<string, number>
): SourceRef[] {
  const seen = new Set<string>();
  const valid: SourceRef[] = [];

  for (const ref of refs) {
    const maxPage = boundsMap.get(ref.documentId);
    if (!maxPage) continue;
    if (ref.pageNumber < 1 || ref.pageNumber > maxPage) continue;

    const key = `${ref.documentId}:${ref.pageNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({ documentId: ref.documentId, pageNumber: ref.pageNumber });
  }

  return valid;
}

/**
 * Strips any fabricated documentId or out-of-range pageNumber citations
 * from SharedKnowledgeRepresentation so only verified uploaded source pages survive.
 */
export function sanitizeSharedKnowledgeCitations(
  knowledge: SharedKnowledgeRepresentation,
  allowedDocuments: DocumentPageBounds[]
): {
  sanitized: SharedKnowledgeRepresentation;
  strippedCitationCount: number;
} {
  const boundsMap = new Map<string, number>();
  for (const doc of allowedDocuments) {
    boundsMap.set(doc.documentId, Math.max(1, doc.pageCount));
  }

  let stripped = 0;

  const cleanRefs = (refs: SourceRef[]): SourceRef[] => {
    const valid = filterValidSourceRefs(refs, boundsMap);
    stripped += refs.length - valid.length;
    return valid;
  };

  const sanitized: SharedKnowledgeRepresentation = {
    ...knowledge,
    hierarchicalOutline: knowledge.hierarchicalOutline
      .filter((item) => {
        const maxPage = boundsMap.get(item.documentId);
        if (!maxPage || item.pageStart < 1 || item.pageEnd > maxPage) {
          stripped += 1;
          return false;
        }
        return true;
      })
      .map((item) => ({
        ...item,
        pageEnd: Math.max(item.pageStart, item.pageEnd),
      })),
    mainTopics: knowledge.mainTopics.map((topic) => ({
      ...topic,
      sourceRefs: cleanRefs(topic.sourceRefs),
    })),
    keyConcepts: knowledge.keyConcepts.map((concept) => ({
      ...concept,
      sourceRefs: cleanRefs(concept.sourceRefs),
    })),
    terminologyAndNames: knowledge.terminologyAndNames.map((term) => ({
      ...term,
      sourceRefs: cleanRefs(term.sourceRefs),
    })),
    processesAndSequences: knowledge.processesAndSequences.map((proc) => ({
      ...proc,
      steps: proc.steps.map((step) => ({
        ...step,
        sourceRefs: cleanRefs(step.sourceRefs),
      })),
    })),
    conceptRelationships: knowledge.conceptRelationships.map((rel) => ({
      ...rel,
      sourceRefs: cleanRefs(rel.sourceRefs),
    })),
    importantNumbersAndFacts: knowledge.importantNumbersAndFacts.map(
      (fact) => ({
        ...fact,
        sourceRefs: cleanRefs(fact.sourceRefs),
      })
    ),
    unreadableOrUncertainSections:
      knowledge.unreadableOrUncertainSections.filter((sec) => {
        const maxPage = boundsMap.get(sec.documentId);
        return Boolean(maxPage && sec.pageNumber >= 1 && sec.pageNumber <= maxPage);
      }),
  };

  return { sanitized, strippedCitationCount: stripped };
}
