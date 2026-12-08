// @stewart/atlassian — single public surface (barrel).
export {
  AtlassianError,
  isJiraKey,
  normalizeJiraKey,
  parseConfluenceUrl,
  parseSiteRef,
  type AtlassianErrorCode,
  type AtlassianSiteConfig,
  type AtlassianSiteStatus,
  type ConfluenceChild,
  type ConfluencePage,
  type ConfluenceSearchRow,
  type JiraComment,
  type JiraIssue,
  type JiraSearchRow,
  type JiraTransition,
  type Page,
} from "./types.js";
export {
  AtlassianClient,
  DEFAULT_MAX_BYTES,
  serverDetail,
  type ClientOpts,
} from "./client.js";
export { adfToText, textToAdf } from "./adf.js";
export { markdownToAdf } from "./adf-md.js";
export { storageToText } from "./storage.js";
export { listChildren, getPage, searchPages, updatePage, getPageWriteState, putPage, type PageWriteState, type PageWrite } from "./confluence.js";
export { markdownToStorageXml, xmlEscape } from "./storage-xml.js";
export {
  addComment,
  createIssue,
  getComments,
  getIssue,
  getIssueDescription,
  getIssueSummary,
  getTransitions,
  myself,
  requireJql,
  searchIssues,
  transitionIssue,
  updateIssueDescription,
  updateIssueSummary,
  type CreateIssueReq,
  type IssueDescription,
} from "./jira.js";
export { resolveAssigneeId } from "./assignee.js";
export {
  inferIssueType,
  listCreatableTypes,
  resolveCreateIssueType,
  unfillableFields,
  type CreatableType,
  type ResolvedCreateIssueType,
} from "./createmeta.js";
export {
  AtlassianCredentials,
  type CredentialsDeps,
  type SecretRegistry,
} from "./credentials.js";
export {
  atlassianTools,
  type AtlassianToolDeps,
} from "./tools.js";
export {
  DATA_MARKER,
  DESCRIPTION_CAP,
  COMMENT_CAP,
  PAGE_BODY_CAP,
  capText,
  projectOutput,
  formatAtlassianError,
} from "./format.js";
