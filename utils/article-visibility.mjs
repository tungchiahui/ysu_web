export function articleVisibilityField(z) {
  return z.enum(['public', 'private']).optional()
}
