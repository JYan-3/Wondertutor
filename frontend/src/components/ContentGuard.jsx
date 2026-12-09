import { useEffect } from 'react'
import { blockedWordMessage, findBlockedWord } from '../lib/contentFilter'

// One listener for every text box: a rude word marks the field invalid, shows the reason and stops the form
// from being sent. Private reports to admin opt out with data-content-filter="off", and admin pages are skipped.
const SKIPPED_TYPES = ['password', 'email', 'url', 'tel', 'number', 'date', 'time', 'search', 'hidden', 'file', 'checkbox', 'radio']
const guarded = (el) => (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !SKIPPED_TYPES.includes(el.type)))
  && !el.closest('[data-content-filter="off"]') && !window.location.pathname.startsWith('/admin')

function checkField(el) {
  if (!guarded(el)) return
  const word = findBlockedWord(el.value) || ''
  if ((el.dataset.blockedWord || '') === word) return // nothing changed since the last key
  el.dataset.blockedWord = word
  el.setCustomValidity(word ? blockedWordMessage(word) : '')
  if (word) { el.setAttribute('aria-invalid', 'true'); el.reportValidity() }
  else el.removeAttribute('aria-invalid')
}

export default function ContentGuard() {
  useEffect(() => {
    const onInput = (e) => checkField(e.target)
    document.addEventListener('input', onInput, true)
    return () => document.removeEventListener('input', onInput, true)
  }, [])
  return null
}
