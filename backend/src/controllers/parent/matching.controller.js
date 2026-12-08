import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { criteriaSchema } from '../../utils/matchingCriteria.js'
import { referenceWhere } from '../../utils/publicIds.js'
import { AppError } from '../../utils/AppError.js'
import { tutorRecommendationsForParent } from '../../services/matchingApp.service.js'
import { withSavedTutorLocation } from '../../services/tutorSearchScope.js'

// The retrieval + ranking lives in services/matchingApp.service.js so the AI assistant can reuse it without saving
const runMatching = (criteria, parentId) => tutorRecommendationsForParent(criteria, parentId)

// A parent changing result filters reruns the same engine without saving a
// MatchingRequest, including when those results originated in the read-only AI.
export async function previewMatching(req, res) {
  const raw = z.object({ criteria: criteriaSchema }).parse(req.body).criteria
  const childId = raw.childId
    ? (await prisma.child.findFirst({ where: { ...referenceWhere(raw.childId), parentId: req.parent.id } }))?.id ?? null
    : null
  if (raw.childId && !childId) throw new AppError(404, 'Child not found')
  const criteria = withSavedTutorLocation({ ...raw, childId }, req.parent)
  res.json({ criteria, ...await runMatching(criteria, req.parent.id) })
}

// POST /parent/matching: run the matching and save the search for traceability (MatchingRequest)
export async function createMatching(req, res) {
  const { source = 'WIZARD', criteria: raw } = z
    .object({ source: z.enum(['WIZARD', 'CHATBOT']).optional(), criteria: criteriaSchema })
    .parse(req.body)

  // childId must be one of this parent's children
  const childId = raw.childId
    ? (await prisma.child.findFirst({ where: { ...referenceWhere(raw.childId), parentId: req.parent.id } }))?.id ?? null
    : null
  if (raw.childId && !childId) throw new AppError(404, 'Child not found')
  // Matching and saved criteria keep numeric foreign keys internally.
  const criteria = withSavedTutorLocation({ ...raw, childId }, req.parent)

  const results = await runMatching(criteria, req.parent.id)
  const saved = await prisma.matchingRequest.create({
    data: {
      parentId: req.parent.id,
      childId,
      source,
      criteria,
      results: (results.total ? results.tutors : results.onlineAlternatives.tutors).map((r) => ({ tutorId: r.id, score: r.match.score, reasons: r.match.reasons, mode: r.searchMode, onlineAlternative: !results.total })),
    },
  })
  res.status(201).json({ id: saved.id, criteria, ...results })
}

// GET /parent/matching/latest: "Continue where you left off" (re-run so ratings/availability are fresh)
export async function latestMatching(req, res) {
  const last = await prisma.matchingRequest.findFirst({ where: { parentId: req.parent.id }, orderBy: { createdAt: 'desc' } })
  if (!last) return res.json({ matching: null })
  const criteria = criteriaSchema.safeParse(last.criteria)
  if (!criteria.success) return res.json({ matching: null })
  const results = await runMatching(criteria.data, req.parent.id)
  res.json({ matching: { id: last.id, criteria: criteria.data, ...results, createdAt: last.createdAt } })
}
