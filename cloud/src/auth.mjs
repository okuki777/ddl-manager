import crypto from 'node:crypto'

export const USERNAME_RE = /^[A-Za-z0-9_.@-]{3,32}$/
export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 128
export const MAX_DISPLAY_NAME_LENGTH = 60
export const MAX_DEVICE_ID_LENGTH = 128
export const MAX_DEVICE_NAME_LENGTH = 80
export const MAX_PLATFORM_LENGTH = 32

export function normalizeUsername(value) {
  if (typeof value !== 'string') return ''
  return value.trim()
}

export function isValidUsername(value) {
  return USERNAME_RE.test(value)
}

export function validatePassword(value) {
  if (typeof value !== 'string') return '密码不能为空'
  if (value.length < MIN_PASSWORD_LENGTH) return `密码至少需要 ${MIN_PASSWORD_LENGTH} 个字符`
  if (value.length > MAX_PASSWORD_LENGTH) return `密码不能超过 ${MAX_PASSWORD_LENGTH} 个字符`
  return null
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')
  return { salt, hash }
}

export function verifyPassword(password, salt, expectedHash) {
  try {
    const actual = crypto.scryptSync(password, salt, 64)
    const expected = Buffer.from(expectedHash, 'hex')
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

export function issueToken() {
  return crypto.randomBytes(32).toString('base64url')
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export function generatePassword() {
  return crypto.randomBytes(12).toString('base64url')
}

export function safeEqualText(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}
