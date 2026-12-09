// Picture check with Cloudinary's AI moderation add-on (Amazon Rekognition). Turned on with
// CLOUDINARY_MODERATION=aws_rek once the add-on is enabled in the Cloudinary console.
// Rekognition flags nudity, rude gestures (middle finger), violence, drugs and hate symbols.
// Uploads are tagged for moderation in the upload signature; the server reads the result back
// from Cloudinary before saving, so the browser cannot skip the check.
import { v2 as cloudinary } from 'cloudinary'
import { env } from '../config/env.js'
import { prisma } from '../config/prisma.js'
import { AppError } from '../utils/AppError.js'

export const MODERATION_KIND = 'aws_rek'
export const moderationOn = () => env.cloudinary.moderation === MODERATION_KIND && Boolean(env.cloudinary.apiKey && env.cloudinary.apiSecret)
export const REJECTED_MESSAGE = 'This picture cannot be used because it may contain nudity, rude gestures or other unsafe content. Please choose another picture.'

// res.cloudinary.com/<cloud>/image/<upload|authenticated>/[s--sig--/][v123/]<public id>.<ext>
export function cloudinaryAsset(url) {
  const prefix = `https://res.cloudinary.com/${env.cloudinary.cloudName}/image/`
  if (!url || !String(url).startsWith(prefix)) return null
  const match = /^(upload|authenticated)\/(?:s--[\w-]+--\/)?(?:v\d+\/)?(.+)\.(jpe?g|png|pdf)$/i.exec(String(url).slice(prefix.length))
  return match && { type: match[1], id: match[2], format: match[3].toLowerCase() }
}

// approved | rejected | pending (still being checked or the check failed)
export async function moderationStatus(url) {
  const asset = cloudinaryAsset(url)
  if (!asset || asset.format === 'pdf') return 'approved' // PDFs are not checked; admin reviews documents
  try {
    const { cloudName, apiKey, apiSecret } = env.cloudinary
    const r = await cloudinary.api.resource(asset.id, { type: asset.type, resource_type: 'image', cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret })
    const status = r.moderation?.find(m => m.kind === MODERATION_KIND)?.status ?? r.moderation_status
    return ['approved', 'rejected'].includes(status) ? status : 'pending'
  } catch {
    return 'pending'
  }
}

// Public pictures (profile, child, review, achievement): nothing unchecked is saved
export async function assertCleanImage(url) {
  if (!url || !moderationOn()) return
  const status = await moderationStatus(url)
  if (status === 'rejected') throw new AppError(400, REJECTED_MESSAGE)
  if (status !== 'approved') throw new AppError(503, 'We could not check this picture yet. Please try again in a moment.')
}

// Lesson evidence is kept so check-in is never blocked by a wrong flag; admin is told to look at it instead
export async function flagLessonImage(url, booking) {
  if (!url || !moderationOn()) return false
  const status = await moderationStatus(url)
  if (status === 'approved') return false
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })
  if (admins.length) await prisma.notification.createMany({ data: admins.map(a => ({ userId: a.id, type: 'IMAGE_FLAGGED', title: 'Lesson picture needs checking',
    message: `A picture uploaded for the ${booking.subject} lesson (${booking.ref}) ${status === 'rejected' ? 'was flagged by the image check' : 'could not be checked automatically'}. Please review it.`,
    link: '/admin/bookings' })) })
  return true
}
