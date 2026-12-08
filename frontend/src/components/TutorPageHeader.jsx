import { useEffect } from 'react'
import { PageTitle } from './ui/Common'

export default function TutorPageHeader({ title, subtitle, right }) {
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [])

  return <header className="tutor-heading mb-6">
    <PageTitle title={title} subtitle={subtitle} sparkle={false}
      right={right && <div className="tutor-heading-actions flex min-w-0 flex-wrap items-center gap-2">{right}</div>} />
  </header>
}
