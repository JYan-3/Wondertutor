// Shared rude-word check for text other people can see (names, bios, messages, reasons, reports, quizzes).
// A word list, not an AI classifier: it catches common swearing and insults, including spaced or
// symbol-masked spellings like "f*ck", "sh1t" or "s t u p i d". The frontend keeps a copy in lib/contentFilter.js.
export const normalizedText = (value) => String(value || '').normalize('NFKC').toLowerCase()
  .replace(/[​-‏‪-‮⁠﻿]/g, '')
  .normalize('NFD').replace(/\p{M}/gu, '')
const canonical = (value) => normalizedText(value)
  .replace(/[0134578@$!]/g, (c) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', '$': 's', '!': 'i' })[c])

// English swearing and insults, then Malay and Cantonese/Hokkien slang common in Malaysia
export const BLOCKED_WORDS = [
  'fuck', 'fucker', 'fucking', 'fucked', 'motherfucker', 'shit', 'bullshit', 'bitch', 'asshole', 'bastard', 'dick', 'cunt',
  'pussy', 'slut', 'whore', 'stupid', 'idiot', 'dumb', 'moron', 'retard', 'retarded',
  'bodoh', 'bangang', 'sial', 'celaka', 'keparat', 'puki', 'pukimak', 'pundek', 'kimak', 'cibai', 'sohai', 'kannina', 'lancau', 'lanjiao',
]
// Letters may be split by spaces or symbols, but the word must not sit inside a longer word ("Dickson", "dumbbell")
const separated = (word) => new RegExp(`(?:^|[^a-z])${[...word].join('[\\W_]*')}(?:$|[^a-z])`, 'i')
const wordPatterns = BLOCKED_WORDS.map(word => [word, separated(word)])
const censored = /(?:^|[^a-z])(f[\W_]*[u*][\W_]*c?[\W_]*k|sh[\W_]*[i*][\W_]*t|b[\W_]*[i*][\W_]*tch)(?:$|[^a-z])/i
const chinese = /傻[逼屄]|[操肏]你|他[妈媽]的|去死|死全家|[废廢]物|笨蛋|白[痴癡]|蠢[货貨猪豬]|滚蛋/u
const threats = /\b(?:kill|hurt|rape)\s+(?:you|him|her|them|your\s+(?:child|family))\b/i

// Returns the rude word that was found, or null when the text is fine
export function findBlockedWord(value) {
  const raw = String(value ?? '')
  if (!raw.trim()) return null
  const plain = normalizedText(raw)
  const masked = canonical(raw)
  for (const [word, pattern] of wordPatterns) if (pattern.test(plain) || pattern.test(masked)) return word
  const hit = censored.exec(plain) || censored.exec(masked) || chinese.exec(plain) || threats.exec(plain)
  return hit ? (hit[1] || hit[0]).trim() : null
}

export const blockedWordMessage = (word) => `Please remove "${word}" and keep your words polite.`
