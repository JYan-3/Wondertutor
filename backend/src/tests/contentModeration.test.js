// Rude-word filter on typed text and the Cloudinary picture check
import { jest } from '@jest/globals'
import { v2 as cloudinary } from 'cloudinary'
import { env } from '../config/env.js'
import { prisma } from '../config/prisma.js'
import { findBlockedWord } from '../utils/contentFilter.js'
import { flagLessonImage } from '../services/imageModeration.service.js'
import { api, makeAdmin, makeParent, makeTutor, resetDb, startServer, stopServer } from './helpers.js'

let p, t, admin
beforeAll(async () => {
  await resetDb()
  await startServer()
  p = await makeParent()
  t = await makeTutor()
  admin = await makeAdmin()
})
afterAll(stopServer)

test('the word list catches swearing, insults and masked spellings but not normal words', () => {
  for (const text of ['You are stupid', 'what the f*ck', 'S T U P I D', 'sh1t lesson', 'idiot!', 'dia bodoh', 'kamu cibai', '你是笨蛋'])
    expect(findBlockedWord(text)).not.toBeNull()
  for (const text of ['Dickson teaches maths', 'Bring a dumbbell', 'Social studies and Sejarah', 'Classic assessment', 'I am happy with the lesson', ''])
    expect(findBlockedWord(text)).toBeNull()
})

test('rude words are refused on saved text, but private complaints can quote them', async () => {
  const bio = await api(t.token).put('/tutor/profile', { bio: 'I do not teach stupid students.' })
  expect(bio.status).toBe(400)
  expect(bio.message).toMatch(/"stupid"/)
  expect((await api(t.token).put('/tutor/profile', { bio: 'Patient maths tutor; my student Dickson improved a lot.' })).status).toBe(200)
  const child = await api(p.token).post('/parent/children', { name: 'Amy', educationLevel: 'PRIMARY', grade: 3, notes: 'She is not dumb, just shy' })
  expect(child.status).toBe(400)
  const complaint = await api(p.token).post('/parent/complaints', { category: 'Other', description: 'The tutor called my child stupid during the lesson.' })
  expect(complaint.status).toBe(201)
})

describe('picture check', () => {
  const saved = { ...env.cloudinary }
  let resource
  beforeAll(() => Object.assign(env.cloudinary, { cloudName: 'test-cloud', apiKey: 'key', apiSecret: 'secret', moderation: 'aws_rek' }))
  afterAll(() => { Object.assign(env.cloudinary, saved); resource?.mockRestore() })
  const photo = (name) => `https://res.cloudinary.com/test-cloud/image/upload/v1/wondertutor/parents/${name}.jpg`
  const answer = (value) => { resource?.mockRestore(); resource = jest.spyOn(cloudinary.api, 'resource').mockImplementation(value) }

  test('upload signatures ask Cloudinary to check pictures, but not PDFs', async () => {
    expect((await api(p.token).post('/uploads/signature', {})).moderation).toBe('aws_rek')
    expect((await api(t.token).post('/uploads/signature', { pdf: true })).moderation).toBeUndefined()
  })

  test('a flagged profile picture is refused; a clean one is saved; an unchecked one must be retried', async () => {
    answer(async () => ({ moderation: [{ kind: 'aws_rek', status: 'rejected' }] }))
    const bad = await api(p.token).put('/parent/profile/photo', { profilePhotoUrl: photo('bad') })
    expect(bad.status).toBe(400)
    expect(bad.message).toMatch(/cannot be used/)
    answer(async () => { throw new Error('offline') })
    expect((await api(p.token).put('/parent/profile/photo', { profilePhotoUrl: photo('later') })).status).toBe(503)
    answer(async () => ({ moderation: [{ kind: 'aws_rek', status: 'approved' }] }))
    expect((await api(p.token).put('/parent/profile/photo', { profilePhotoUrl: photo('good') })).status).toBe(200)
    expect((await prisma.user.findUnique({ where: { id: p.user.id } })).profilePhotoUrl).toBe(photo('good'))
  })

  test('a flagged lesson picture is kept but admin is told to check it', async () => {
    answer(async () => ({ moderation: [{ kind: 'aws_rek', status: 'rejected' }] }))
    const url = 'https://res.cloudinary.com/test-cloud/image/authenticated/v1/wondertutor/attendance/1/shot.jpg'
    expect(await flagLessonImage(url, { subject: 'Maths', ref: 'BK-1' })).toBe(true)
    expect(await prisma.notification.count({ where: { userId: admin.user.id, type: 'IMAGE_FLAGGED' } })).toBe(1)
  })
})
