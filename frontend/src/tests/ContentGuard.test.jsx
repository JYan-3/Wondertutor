import { render, screen, fireEvent } from '@testing-library/react'
import ContentGuard from '../components/ContentGuard'
import { findBlockedWord } from '../lib/contentFilter'

test('the browser word list matches the server rules', () => {
  expect(findBlockedWord('you are s t u p i d')).toBe('stupid')
  expect(findBlockedWord('what the f*ck')).not.toBeNull()
  expect(findBlockedWord('Dickson likes dumbbells')).toBeNull()
})

test('a rude word marks the field invalid while typing; private reports are not checked', () => {
  render(<><ContentGuard />
    <form><textarea aria-label="Bio" /></form>
    <form data-content-filter="off"><textarea aria-label="Complaint" /></form></>)
  const bio = screen.getByLabelText('Bio')
  fireEvent.input(bio, { target: { value: 'my students are stupid' } })
  expect(bio).toHaveAttribute('aria-invalid', 'true')
  expect(bio.validationMessage).toMatch(/"stupid"/)
  fireEvent.input(bio, { target: { value: 'my students are great' } })
  expect(bio).not.toHaveAttribute('aria-invalid')
  expect(bio.validationMessage).toBe('')
  const complaint = screen.getByLabelText('Complaint')
  fireEvent.input(complaint, { target: { value: 'the tutor said stupid' } })
  expect(complaint).not.toHaveAttribute('aria-invalid')
})
