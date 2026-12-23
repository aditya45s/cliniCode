export type AuthUser = { id: string; role: 'PATIENT' | 'DOCTOR'; name: string; abhaId?: string; department?: string }
export type AuthSession = { accessToken: string; refreshToken: string; user: AuthUser; mock: boolean }

export const api: { [key: string]: <T = any>(...args: unknown[]) => Promise<T> } = new Proxy({}, { get: () => async () => [] })

export function storeSession(session: AuthSession) {
  localStorage.setItem('carekare.user', JSON.stringify(session.user))
}

export function clearSession() {
  localStorage.removeItem('carekare.user')
}

export function storedUser(): AuthUser | null {
  const value = localStorage.getItem('carekare.user')
  if (!value) return null
  try {
    return JSON.parse(value) as AuthUser
  } catch {
    clearSession()
    return null
  }
}
