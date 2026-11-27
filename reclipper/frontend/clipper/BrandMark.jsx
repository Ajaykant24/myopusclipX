// The Meme Clipper logo mark (a play triangle cut by a blade). Small and dependency-free: used in the app shell too.
export default function BrandMark({ size = 36, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className={`mc-brandmark ${className}`.trim()} style={{ filter: 'drop-shadow(0 6px 16px rgba(255, 90, 31, 0.45))' }}>
      <defs><linearGradient id="mcbm" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff9a5c" /><stop offset=".55" stopColor="#ff5a1f" /><stop offset="1" stopColor="#c2410c" /></linearGradient></defs>
      <rect width="40" height="40" rx="12" fill="url(#mcbm)" />
      <path d="M13 11v18l15-9z" fill="#150803" />
      <path d="M8 31 32 9" stroke="#fff6ec" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  )
}
