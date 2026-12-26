// Get the best URL from a 7TV badge host object
function get7TVBadgeUrl(badge) {
  if (!badge?.host) return ''
  const files = badge.host.files || []
  const file = files.find((f) => f.name?.endsWith('.webp')) || files.find((f) => f.name?.endsWith('.avif')) || files[0]
  if (!file) return ''
  const base = badge.host.url || ''
  const fullBase = base.startsWith('//') ? `https:${base}` : base
  return (fullBase.endsWith('/') ? fullBase : `${fullBase}/`) + file.name
}

export { get7TVBadgeUrl }
