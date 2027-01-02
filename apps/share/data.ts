export interface Viewer {
  UID: string
  SignedInAs: string
  SignOutRedirect: string
  AddAccountURL: string
  Accounts: ViewerAccount[] | null
}
export interface ViewerAccount {
  UID: string
  Label: string
  Email: string
  Active: boolean
}
export interface NoAccessData {
  Identity: string
  Viewer: Viewer
}
export interface ProfileData {
  BaseURL: string
  Username: string
  DisplayName: string
  Bio: string
  AvatarURL: string
  Appearance: PageAppearance
  ProfileLinks: ProfileLink[] | null
  Identities: ProfileIdentity[] | null
  Shares: ShareItem[] | null
  Agents: AgentItem[] | null
  ShowStats: boolean
  ShowGoals: boolean
}
export interface AgentItem {
  Name: string
  Description: string
  SharedNote: string
  Price: string
  TalkURL: string
}
export interface PageAppearance {
  CustomProperties: Record<string, string> | null
  Theme: string
  AccentHue: string
}
export interface ProfileLink {
  Title: string
  URL: string
}
/** A GitHub account or wallet address. Only Verified means it was proved. */
export interface ProfileIdentity {
  Kind: string
  Network: string
  Value: string
  URL: string
  Added: string
  Changed: string
  VerifiedOn: string
  Verified: boolean
}
export interface ShareItem {
  ShareID: string
  ContentType: string
  Title: string
  CreatedAt: string
}
export interface HandleUnavailableData {
  Username: string
}
export interface ShareDirectData {
  BaseURL: string
  ShareID: string
  CardURL: string
  ContentType: string
  Title: string
  ContentData: string
  Username: string
  ArtifactKind: string
  MarkdownContent: string
  ImageURL: string
  Appearance: PageAppearance
  Viewer: Viewer
}
export interface ArtifactMarkdownData {
  BaseURL: string
  ShareID: string
  CardURL: string
  Title: string
  Username: string
  ContentHTML: string
  MarkdownSource: string
  UpdatedAt: string
  Appearance: PageAppearance
  Viewer: Viewer
}
export interface ArtifactImageData {
  BaseURL: string
  ShareID: string
  CardURL: string
  Title: string
  Username: string
  ImageURL: string
  ContentType: string
  UpdatedAt: string
  Appearance: PageAppearance
  Viewer: Viewer
}
export interface ArtifactPDFData {
  BaseURL: string
  ShareID: string
  CardURL: string
  Title: string
  Username: string
  PDFURL: string
  UpdatedAt: string
  Appearance: PageAppearance
  Viewer: Viewer
}
export interface ArtifactHTMLData {
  BaseURL: string
  ShareID: string
  CardURL: string
  Title: string
  Username: string
  HTMLURL: string
  UpdatedAt: string
  Appearance: PageAppearance
  Viewer: Viewer
}
export interface ArtifactDownloadData {
  BaseURL: string
  ShareID: string
  CardURL: string
  Title: string
  Username: string
  DownloadURL: string
  ContentType: string
  FileType: string
  Filename: string
  UpdatedAt: string
  Appearance: PageAppearance
  Viewer: Viewer
}
export interface ArtifactCSVData {
  Viewer: Viewer
  BaseURL: string
  ShareID: string
  CardURL: string
  Title: string
  Username: string
  Notice: string
  UpdatedAt: string
  Appearance: PageAppearance
  Header: string[] | null
  Rows: string[][] | null
}
export interface ArtifactMemoryData {
  Viewer: Viewer
  BaseURL: string
  ShareID: string
  CardURL: string
  Title: string
  Username: string
  ContentHTML: string
  MarkdownSource: string
  UpdatedAt: string
  Appearance: PageAppearance
  Attachments: MemoryAttachment[] | null
}
export interface SignInData {
  FirebaseAPIKey: string
  FirebaseAuthDomain: string
  FirebaseProjectID: string
  Redirect: string
  PreviewSessionAPI: string
  Accounts: ViewerAccount[] | null
  SignInEnabled: boolean
}
export interface MemoryAttachment {
  Title: string
  Kind: string
  ContentHTML: string
  MarkdownSource: string
  URL: string
  ContentType: string
  FileType: string
  Filename: string
}
