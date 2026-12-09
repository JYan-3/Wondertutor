// A conservative public-review screen, not an AI classifier. Private complaints are deliberately not screened:
// a parent must be able to report or quote abuse to staff. Negative feedback and low ratings remain allowed.
import { findBlockedWord, normalizedText } from '../utils/contentFilter.js'

export const reviewFingerprint = (value) => normalizedText(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export function reviewContentProblem(value) {
  const raw = String(value || '').trim()
  if (!raw) return null // a star-only review is valid
  if (findBlockedWord(raw)) {
    return 'Please remove abusive language or threats from your public review. To report or quote abuse, submit a private complaint instead.'
  }
  if (/https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(raw) || /(?:\+?\d[\s().-]*){9,15}/.test(raw)) {
    return 'Please remove links, email addresses and phone numbers from your public review. Keep personal details in a private complaint.'
  }
  const normalized = normalizedText(raw)
  if (/(.)\1{11,}/u.test(normalized) || /\b([a-z]{2,})(?:\s+\1){7,}\b/i.test(normalized)) {
    return 'Please describe the lesson in your own words without repeated characters or copied spam.'
  }
  return null
}
