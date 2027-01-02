export type Profile = {
  profileKey: string
  label: string
  tenantLabel: string
  environmentType: 'Sandbox' | 'Development' | 'Production'
}

export type ActiveScope = {
  profileKey: string
  organizationId: string
  accountLabel: string
  loggingSetting: 'off' | 'exceptions' | 'all' | 'unknown'
  settingObservedAt: string | null
  captureCoverage: 'unknown'
}

export type Session = {
  operatorLabel: string
  profiles: Profile[]
  generation: string
  expiresAt: string
  activeScope: ActiveScope | null
  capabilities: {
    investigate: boolean
    inspectMaskedText: boolean
    revealOriginal: boolean
    readRegistration: boolean
    exportDiagnostics: boolean
  }
}

export type StudioProps = {
  state: 'loading' | 'anonymous' | 'disconnected' | 'connecting' | 'verifying' | 'connected' | 'revoked' | 'error'
  session: Session | null
  target: Profile | null
  message: string | null
  switchDirectory?: boolean
  connect: (profile: Profile) => void
  disconnect: () => void
  refresh: () => void
}
