export function isAccessCodeConfigured(code) {
  return typeof code === 'string' && /^[\x21-\x7e]{12,128}$/.test(code)
}

export async function hasAccessCode(request, configuredCode) {
  const authorization = request.headers.get('Authorization') || ''
  const code = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
  if (!code || code.length > 1000) return false
  const encode = value => new TextEncoder().encode(value)
  const [left, right] = await Promise.all([code, configuredCode].map(value => crypto.subtle.digest('SHA-256', encode(value))))
  const x = new Uint8Array(left), y = new Uint8Array(right)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}
