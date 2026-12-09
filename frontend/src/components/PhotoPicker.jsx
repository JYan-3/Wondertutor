import { useEffect, useRef, useState } from 'react'
import api, { errorMessage } from '../api/client'
import Avatar from './ui/Avatar'
import Icon from './ui/Icon'

// Uploads an image straight to Cloudinary using a one-time signature from our backend.
export async function uploadImage(file, purpose, bookingId) {
  const attendance = purpose === 'attendance' || purpose === 'attendance-proof'
  const withdrawal = purpose === 'withdrawal-receipt'
  const { data: sig } = await (purpose ? api.post('/uploads/signature', attendance ? { purpose, bookingId } : withdrawal ? { purpose, withdrawalId: bookingId } : { purpose }) : api.post('/uploads/signature'))
  const form = new FormData()
  if (sig.type) {
    form.append('type', sig.type)
    form.append('allowed_formats', sig.allowed_formats)
  }
  form.append('file', file)
  form.append('api_key', sig.apiKey)
  form.append('timestamp', sig.timestamp)
  form.append('folder', sig.folder)
  form.append('signature', sig.signature)
  if (sig.moderation) form.append('moderation', sig.moderation)
  const res = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`, { method: 'POST', body: form })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error?.message || 'Upload failed')
  rejectFlagged(json, attendance)
  const url = sig.type === 'authenticated' ? json.secure_url.replace(/(\/image\/authenticated\/)s--[a-zA-Z0-9_-]+--\//, '$1') : json.secure_url
  return attendance || withdrawal ? { url, version: json.version, signature: json.signature } : url
}

// The picture check (Cloudinary AI moderation) answers in the upload reply. Public pictures that fail are
// refused straight away; lesson evidence is still kept, and admin is asked to look at it.
const REJECTED_PICTURE = 'This picture cannot be used because it may contain nudity, rude gestures or other unsafe content. Please choose another picture.'
function rejectFlagged(json, keep = false) {
  if (!keep && json.moderation?.some(m => m.status === 'rejected')) throw new Error(REJECTED_PICTURE)
}

// Verification documents (NRIC, certificates) may be a PDF or a photo. "auto" lets Cloudinary store either.
export const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
export async function uploadDocument(file, privateDocument = false) {
  if (!DOCUMENT_TYPES.includes(file.type)) throw new Error('Please choose a PDF, JPG or PNG file.')
  if (file.size > 10 * 1024 * 1024) throw new Error('The file must be 10MB or smaller.')
  const { data: sig } = await api.post('/uploads/signature', privateDocument ? { purpose: 'qualification' } : { pdf: file.type === 'application/pdf' })
  const form = new FormData()
  if (privateDocument) {
    form.append('type', sig.type)
    form.append('allowed_formats', sig.allowed_formats)
    if (sig.public_id) form.append('public_id', sig.public_id)
    if (sig.overwrite === false) form.append('overwrite', 'false')
  }
  form.append('file', file)
  form.append('api_key', sig.apiKey)
  form.append('timestamp', sig.timestamp)
  form.append('folder', sig.folder)
  form.append('signature', sig.signature)
  if (sig.moderation) form.append('moderation', sig.moderation)
  const res = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/${privateDocument ? 'image' : 'auto'}/upload`, { method: 'POST', body: form })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error?.message || 'Upload failed')
  rejectFlagged(json)
  return privateDocument ? json.secure_url.replace(/(\/image\/authenticated\/)s--[a-zA-Z0-9_-]+--\//, '$1') : json.secure_url
}

// Message for a failed upload: a missing Cloudinary setup is explained instead of showing a raw 501
export const uploadError = (err) =>
  err?.response?.status === 501 ? 'File upload is not set up yet (Cloudinary keys missing).' : err?.response ? errorMessage(err) : err.message

// Checks the chosen file, uploads it and reports the hosted URL. Shared by every photo control.
export async function pickImage(e, { setBusy, setError, onChange, purpose }) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  if (!['image/jpeg', 'image/png'].includes(file.type)) return setError('Please choose a JPG or PNG image.')
  if (file.size > 5 * 1024 * 1024) return setError('The image must be 5MB or smaller.')
  setError('')
  setBusy(true)
  try {
    onChange(await uploadImage(file, purpose))
  } catch (err) {
    setError(err?.response?.status === 501 ? 'Photo upload is not set up yet (Cloudinary keys missing).' : err?.response ? errorMessage(err) : err.message)
  } finally {
    setBusy(false)
  }
}

// Photo box used on My Profile and the child form. `onChange(url)` gets the hosted image URL.
export default function PhotoPicker({ value, previewValue, purpose, name, onChange, rounded = 'rounded-full' }) {
  const input = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const localPreview = useRef(null)
  useEffect(() => () => { if (localPreview.current) URL.revokeObjectURL(localPreview.current) }, [])

  const clearPreview = () => {
    if (localPreview.current) URL.revokeObjectURL(localPreview.current)
    localPreview.current = null
    setPreview(null)
  }
  const pick = (e) => {
    const file = e.target.files?.[0]
    return pickImage(e, { setBusy, setError, purpose, onChange: (url) => {
      clearPreview()
      if (purpose && file) {
        localPreview.current = URL.createObjectURL(file)
        setPreview(localPreview.current)
      }
      onChange(url)
    } })
  }

  return (
    <div className="flex items-center gap-4">
      <Avatar src={preview || previewValue || (purpose ? null : value)} name={name} className="h-20 w-20" rounded={rounded} text="text-2xl" />
      <div>
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="btn-outline px-4 py-1.5 text-xs">
          <Icon name="camera" className="h-4 w-4" /> {busy ? 'Uploading…' : value ? 'Change photo' : 'Upload photo'}
        </button>
        {value && !busy && <button type="button" onClick={() => { clearPreview(); onChange(null) }} className="ml-3 text-xs font-semibold text-red-500 hover:underline">Remove</button>}
        <div className="mt-1 text-xs text-slate-500">JPG or PNG, up to 5MB</div>
        {error && <div className="mt-1 text-xs text-red-600">{error}</div>}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg" className="hidden" onChange={pick} />
    </div>
  )
}
