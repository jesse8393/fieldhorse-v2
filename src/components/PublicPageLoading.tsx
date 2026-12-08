import Skeleton from './fh/Skeleton.tsx'

// The loading shape of a page outside the shell (Quick guides, Support,
// the legal pages) opened from inside the app. It names the page at once,
// where its heading will be, on the page's own ground and width, so the
// tap reads as answered while the page's code is on its way (states-6
// review). Signed out, the app's splash stands in instead (App.tsx).
export default function PublicPageLoading({ title }: { title: string }) {
  return (
    <div
      className="fh-page-loading"
      role="status"
      aria-busy="true"
      style={{
        minHeight: '100vh',
        background: 'var(--v3-bg)',
        color: 'var(--v3-text)',
        padding: 'calc(12px + env(safe-area-inset-top)) 24px calc(32px + env(safe-area-inset-bottom))'
      }}
    >
      <div aria-hidden="true" style={{ maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Where the page's way back sits. */}
        <Skeleton width={160} height={44} shape="block" />
        <p className="fh-page-loading__title" style={{ margin: '12px 0 0', fontSize: 24, fontWeight: 800, lineHeight: 1.25 }}>{title}</p>
        <Skeleton width="56%" height={14} />
        <Skeleton height={64} shape="block" />
        <Skeleton height={64} shape="block" />
      </div>
      <span className="fhc-vh">Loading {title}</span>
    </div>
  )
}
