export type BuiltinAgentTraceHarnessId =
  | "claude_code"
  | "codex"
  | "opencode"
  | "cursor"
  | "gemini_antigravity"
  | "t3_code"

export type AgentTraceHarnessId =
  | BuiltinAgentTraceHarnessId
  | (string & Record<never, never>)

export type AgentTraceArtifactKind =
  | "transcript_jsonl"
  | "transcript_json"
  | "memory_markdown"
  | "sqlite_db"
  | "other"

export interface DiscoveredTraceArtifact {
  readonly adapterId: AgentTraceHarnessId
  /** Stable, normalized relative path under the adapter root (POSIX slashes). */
  readonly relativeKey: string
  readonly absolutePath: string
  readonly kind: AgentTraceArtifactKind
  readonly sizeBytes: number
  readonly mtimeMs: number
  readonly projectHint?: string
}

export interface ExtractedTraceRecord {
  readonly recordId: string
  readonly adapterId: AgentTraceHarnessId
  readonly sourceRelativeKey: string
  readonly sessionId: string
  readonly role: "user" | "assistant" | "system" | "tool" | "memory"
  readonly timestampMs: number
  readonly projectHint?: string
  readonly text: string
  readonly toolNames?: readonly string[]
}

export interface DiscoveryContext {
  readonly homeDir: string
  readonly platform: NodeJS.Platform
  readonly maxFilesPerAdapter?: number
  readonly maxFileBytes?: number
  readonly maxDepth?: number
  /** Optional adapter-specific root overrides (used in tests and custom installs). */
  readonly rootOverrides?: Partial<Record<string, readonly string[]>>
}

export interface AgentTraceAdapter {
  readonly id: AgentTraceHarnessId
  readonly displayName: string
  discover(ctx: DiscoveryContext): Promise<readonly DiscoveredTraceArtifact[]>
  extractForIndex(
    artifact: DiscoveredTraceArtifact,
    options?: {
      readonly maxRecords?: number
      readonly maxCharsPerRecord?: number
    }
  ): Promise<readonly ExtractedTraceRecord[]>
}

export type SecretCategory =
  | "private_key_block"
  | "openai_or_anthropic_key"
  | "github_token"
  | "aws_access_key"
  | "stripe_key"
  | "slack_token"
  | "google_key"
  | "gitlab_token"
  | "npm_token"
  | "huggingface_token"
  | "sendgrid_key"
  | "telegram_bot_token"
  | "ditto_token"
  | "hippius_key"
  | "jwt"
  | "url_credentials"
  | "auth_header"
  | "credential_assignment"
  | "high_entropy_secret"

export interface SecretFinding {
  readonly category: SecretCategory
  readonly start: number
  readonly end: number
}

export interface SecretScanResult {
  readonly redactedText: string
  readonly findingCount: number
  readonly countsByCategory: Readonly<Partial<Record<SecretCategory, number>>>
  /**
   * True whenever any secret or high-entropy credential was detected.
   * Marks the record locally quarantined from any future DITTO-2969 donation.
   */
  readonly donationQuarantined: boolean
}

export interface EncryptedBackupManifestArtifactV1 {
  readonly adapterId: AgentTraceHarnessId
  readonly relativeKey: string
  readonly kind: AgentTraceArtifactKind
  readonly sizeBytes: number
  readonly mtimeMs: number
  readonly sha256Hex: string
  readonly chunkIds: readonly string[]
  readonly secretFindingsCount: number
}

export interface EncryptedBackupManifestV1 {
  readonly version: 1
  readonly snapshotId: string
  readonly deviceId: string
  readonly createdAt: string
  readonly scrubbedSecrets: boolean
  readonly artifacts: readonly EncryptedBackupManifestArtifactV1[]
}
