# Atlassian (Rovo) MCP server, and how a Claude Code skill could use it for Jira tickets

Researched 2026-12-07. Primary sources only. Short names used below:

- **GS** = https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/ (redirect target of `/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/`)
- **ST** = https://support.atlassian.com/atlassian-ai-gateway/docs/supported-tools/
- **README** = https://github.com/atlassian/atlassian-mcp-server (raw: https://raw.githubusercontent.com/atlassian/atlassian-mcp-server/main/README.md)
- **ADMIN** = https://support.atlassian.com/security-and-access-policies/docs/control-atlassian-mcp-server-settings/
- **PERM** = https://support.atlassian.com/security-and-access-policies/docs/configure-atlassian-mcp-server-permissions/
- **AUTH** = https://support.atlassian.com/atlassian-ai-gateway/docs/authentication-and-authorization/
- **CC-MCP** = https://code.claude.com/docs/en/mcp

## Short answer

1. The Atlassian MCP server (formerly "Rovo MCP") is Atlassian's official cloud-hosted remote MCP server. It is GA, and the recommended endpoint is now `https://mcp.atlassian.com/v2/mcp`. It covers Jira, Confluence, Compass, JSM, Bitbucket, Loom and more.
2. In Claude Code: `claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp`, then `/mcp` to sign in through the browser (OAuth 2.1). No token is pasted anywhere.
3. It acts as the signed-in user, so Jira permissions apply. Admins can block Read/Write/Search groups. Delete and manage groups are off by default.
4. A skill can do epic, then child tasks with `parent`, then web links with `createJiraIssueRemoteIssueLink`. It must show a plan first. Atlassian's own `spec-to-backlog` skill does exactly this.
5. The docs give no published rate limit, no cap on custom fields, and no "only edit your own issues" rule. Those are open (see the end).

## 1. What it is

- **Hosted remote MCP server, named "Atlassian MCP server"** (older docs and URLs say "Atlassian Rovo MCP server"). README: "cloud-hosted bridge" and "Official remote MCP server for Atlassian" (README, repo About and intro).
- **Endpoint:** `https://mcp.atlassian.com/v2/mcp` (GS, "Step 1"; README "How it works"). v1 endpoints `https://mcp.atlassian.com/v1/mcp` and `/v1/mcp/authv2` still work for now, and v1 starts exposing v2 tools on 1 March 2027 (GS intro; https://support.atlassian.com/atlassian-ai-gateway/docs/how-to-upgrade-from-atlassian-mcp-v1-to-atlassian-mcp-v2/). The legacy SSE endpoint `/v1/sse` is unsupported after 30 June 2026 (README "How it works"). **Use v2. v2 has different tool names from v1** (README skills/README.md: https://raw.githubusercontent.com/atlassian/atlassian-mcp-server/main/skills/README.md, "What changed between v1 and v2").
- **Status:** README badge "Status: Generally Available". Individual tool groups can be Beta (e.g. artifacts) (ST, "Artifacts tools"). All the Jira groups I needed are not marked Beta (ST).
- **Products:** README table lists Jira, Confluence, Bitbucket Cloud, Jira Service Management, Atlassian platform/Teamwork Graph, Loom, Goals, Projects, Teams, Focus, Talent, Compass. Two caveats from the README: JSM tools work with API token auth only, and Compass works with OAuth only. The admin page ADMIN still says "Jira, Confluence, and Compass" (older wording).
- **Cost note:** only "Enriched" tools (e.g. `searchAtlassian`, `getTeamworkGraphContext`) use Rovo credits (GS, final paragraph; ST "Enriched tools"). The Jira tools below are not marked Enriched in ST (unverified for each tool).
- **Tool exposure model:** only "Primary" tools are shown to the agent. Others are found with `discover` and run through `executeRead`, `executeWrite` or `executeDestructive`. `?tools=all` returns a flat list (ST "How the Atlassian MCP server exposes tools").

## 2. Connecting from Claude Code, and auth

**Command (GS, "Claude Code"; README "Let your agent do the setup" table):**

```
claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp
```

Then run `/mcp` inside a Claude Code session and sign in. This matches the generic Claude Code HTTP syntax `claude mcp add --transport http <name> <url>` (CC-MCP, "Option 1: Add a remote HTTP server"). Claude Code's `/mcp` sign-in flow: CC-MCP "Authenticate with remote MCP servers". `claude mcp login <name>` also works from the shell (CC-MCP, "Authenticate from the command line"). Scope flags `--scope project` or `--scope user` are covered in CC-MCP "Add a server from setup instructions...".

**Config form:** a JSON entry that has a `url` but no `type` is an error in Claude Code. It needs `"type": "http"` (CC-MCP, Option 1). Atlassian's own Claude Desktop JSON sample omits `type` (GS "Claude Desktop"), so do not copy it into `.mcp.json` as-is.

**Auth (AUTH; https://support.atlassian.com/atlassian-ai-gateway/docs/configure-oauth-2-1/):**
- OAuth 2.1 is the default and recommended method. Browser consent screen; the user grants access to apps and scopes. Tokens are never shared between users.
- API token auth (personal API token via Basic auth, or service-account key via Bearer) exists but "is only available if enabled by your organization admin" and is recommended only for non-interactive use (AUTH). For a designer working interactively, use OAuth.
- Hard rule for the skill: never ask the user to paste a token or put one in `.mcp.json`/chat. Claude Code handles the OAuth token itself (CC-MCP, "Authenticate with remote MCP servers"). Atlassian's OAuth page also says "avoid custom or hardcoded tokens" (configure-oauth-2-1, "Security best practices").
- Troubleshooting note: OAuth redirect uses `http://localhost:3334` (https://support.atlassian.com/atlassian-ai-gateway/docs/troubleshoot-and-verify-your-setup/, "Common setup problems"). This is from the troubleshooting page for `mcp-remote`; unverified for Claude Code's native flow.

**What an admin must (or may) do** (ADMIN; PERM):
- Nothing is required if defaults are kept. Atlassian-supported domains (Anthropic is named as an example partner in https://support.atlassian.com/security-and-access-policies/docs/understand-atlassian-mcp-server/) are allowed by default. Whether Claude Code's own OAuth client falls under those domains is **unverified**.
- Admin controls: Atlassian Administration > Connectors > Atlassian MCP server. There you can block or add domains (OAuth only), toggle API-token auth, and use the **Permissions** tab to allow or block Read / Write / Search (ADMIN; PERM). If Write is blocked, users see "Access denied: Your organization admin has not authorized the write permission." (PERM).
- `delete_jira` and `manage_jira` are **disabled by default** and must be enabled by an admin (ST "delete_jira", "manage_jira"; README).
- IP allowlists also apply; a blocked IP gives "You don't have permission to connect from this IP address..." even after a successful OAuth sign-in (ADMIN; README "Troubleshooting common issues").

## 3. Jira tools (v2 names, from ST)

Every call needs a `cloudId`. `getAccessibleAtlassianResources` is the "required first call" (ST "Common tools"). README suggests pinning cloudId and project key in AGENTS.md to save calls (README "Tips and tricks").

ST gives only one-line descriptions. **Full input schemas are not on the docs page**; they are returned at runtime (`discover` returns "toolSchema", ST "Common tools"). Inputs below are therefore marked by source: [ST] = stated in the docs table, [skill] = seen in Atlassian's own example skills in the repo, otherwise unverified.

| Need | Tool | R/W | Permission group | What it does / known inputs |
|---|---|---|---|---|
| Site id | `getAccessibleAtlassianResources` (Primary) | read | common | Lists sites with `cloudId` (ST). |
| Who am I | `atlassianUserInfo`, `getJiraCurrentUser` | read | common / read_jira | Current user (ST). |
| Search issues | `searchJiraIssuesUsingJql` (Primary) | read | `search_jira` | "Search Jira work items using JQL" (ST). Inputs: JQL string, `maxResults` (README tip uses `maxResults: 10`). Exact schema unverified. |
| Get issue | `getJiraIssue` (Primary) | read | `read_jira` | "Get a Jira work item by ID or key" (ST). Needs `cloudId` + key (inferred). |
| Projects | `listJiraProjects` | read | `read_jira` | Spaces visible to user (ST). The skill example passes `cloudId`, `action="create"` ([skill] capture-tasks-from-meeting-notes, Step 3: https://raw.githubusercontent.com/atlassian/atlassian-mcp-server/main/skills/capture-tasks-from-meeting-notes/SKILL.md). |
| Issue types | `listJiraProjectIssueTypesMetadata` | read | `read_jira` | All work item types in a space (ST). Inputs `cloudId`, `projectIdOrKey` ([skill] same file, Step 6). |
| Create metadata | `getJiraIssueTypeMetaWithFields` | read | `read_jira` | Field schema for one type in a project "for creating work items with correct fields" (ST). Inputs `cloudId`, `projectIdOrKey`, `issueTypeId` ([skill] spec-to-backlog "Custom Required Fields": https://raw.githubusercontent.com/atlassian/atlassian-mcp-server/main/skills/spec-to-backlog/SKILL.md). |
| Create issue | `createJiraIssue` (Primary) | **write** | `write_jira` | "Create a new Jira work item" (ST). Inputs seen in [skill]: `cloudId`, `projectKey`, `issueType`, `summary`, `description`, `assignee` (account ID), `parent` (key), top-level `priority`, and `additional_fields={"customfield_NNNNN": ...}` for custom fields (spec-to-backlog; skills/README.md says v2 uses `issueType`/`assignee`, not v1 `issueTypeName`/`assignee_account_id`). |
| Edit issue | `editJiraIssue` (Primary) | **write** | `write_jira` | "Edit an existing work item; only fields editable on that work item can be set" (ST). Input schema unverified. |
| Transition | `transitionJiraIssue` (Primary) | **write** | `write_jira` | "Transition to a new status, and/or assign it to a sprint or backlog" (ST). Needs a transition id from `listJiraIssueTransitions` (read; ST), id requirement inferred. |
| Comment | `addOrEditJiraIssueComment` (Primary) | **write** | `write_jira` | Add a comment or edit an existing one (ST). Replaces v1 `addCommentToJiraIssue` (skills/README.md). |
| Link issues | `createJiraIssueLink` | **write** | `write_jira` | "Create a link between two Jira work items" (ST). Types from `listJiraIssueLinkTypes` (read; ST). |
| Link to URL | `createJiraIssueRemoteIssueLink` | **write** | `write_jira` | "Create a web link on a work item for a Confluence page or external URL" (ST). Read back with `listJiraIssueRemoteIssueLinks` (read; ST). |
| Re-parent | `convertJiraIssueHierarchy` | **write** | `write_jira` | Convert a work item to a sub-task under a parent and back, "with preview steps before the change is made" (ST). |
| Look up person | `lookupJiraAccountId` | read | `read_jira` | Display name or email to account ID (ST). |
| Attach file | `uploadAttachmentToJiraIssue` | **write** | `write_jira` | "Attach a local file" (ST). Possibly useful for Figma exports; unverified. |
| Delete | `deleteJiraIssue`, `deleteJiraComment`, `deleteJiraIssueAttachment` | destructive | `delete_jira` (off by default) | Permanent (ST). The skill should not use these. |

Read-only vs write follows the permission-group names in ST (`read_jira`, `search_jira`, `write_jira`) and the `executeRead` / `executeWrite` / `executeDestructive` split, which "is used to apply agent-level confirmation" (ST "Common tools").

## 4. Permissions model

- **Acts as the signed-in user.** README "Permission management": "Access is granted only to data that the user already has permission to view... All actions respect existing project or space-level roles. OAuth and API token authentication both honor configured scopes and Atlassian permissions." Also GS: "all actions respect users' existing access controls and permissions".
- **Scopes** per group (ST): `read:jira:agent-interface`, `write:jira:agent-interface`, `search:jira:agent-interface`, `delete:jira:agent-interface`, `manage:jira:agent-interface`. OAuth tokens are tied to a `cloudId` (site) (configure-oauth-2-1, "Cloud IDs and allowlists"). Changed scopes may need re-consent.
- **Admin layer:** Read/Write/Search toggles per app, which now take precedence over Connected Apps settings (PERM, intro).
- **Rate limits:** **Not found.** I tried `https://support.atlassian.com/atlassian-rovo-mcp-server/docs/rate-limits/` and got HTTP 404. The only usage limit documented is Rovo credits for Enriched tools (GS; https://support.atlassian.com/atlassian-ai-gateway/docs/use-atlassian-mcp-server/). Treat Jira API rate limits as **unverified**.
- **Custom fields / issue types:** No stated limit in ST or README. Practically, `createJiraIssue` accepts custom fields via `additional_fields` and `getJiraIssueTypeMetaWithFields` tells you which are required ([skill] spec-to-backlog). `editJiraIssue` can only set fields editable on that item (ST). Whether `additional_fields` supports every custom field type (e.g. rich-text, cascading) is **unverified**. Screens/field config are managed in Jira; `updateJiraScreen` is in the off-by-default `manage_jira` group (ST).
- **Audit:** every tool use is logged under "Rovo MCP User Actions" (README "Admin notes").

## 5. What a skill should do to be safe

Supported by the docs:
- **Show before create.** Atlassian's own skills do it: capture-tasks says "CRITICAL: Always show the parsed action items to the user BEFORE creating any tasks... Do NOT create tasks until user confirms" (capture-tasks Step 5); spec-to-backlog says "Wait for user confirmation" and "Present Breakdown" before create (spec-to-backlog Steps 4-5), and offers to create a subset first for 15+ tickets. Docs overall: "review high-impact changes before confirming" (GS disclaimer; README "Security"; ADMIN).
- **Least privilege / human confirmation for destructive actions:** README "Security": "For any high-impact or destructive action, require human confirmation." Destructive tools are off by default (ST).
- **Claude Code side:** you can pre-approve or deny MCP tools by name, `mcp__<server>__<tool>`, e.g. `mcp__atlassian__*` (https://code.claude.com/docs/en/permissions.md, MCP section). Skills can set `allowed-tools` and `disable-model-invocation: true` so a create skill only runs when the user invokes it (https://code.claude.com/docs/en/skills.md). Tool names depend on the server name you choose in `claude mcp add`; here `atlassian`. With `discover`/`executeWrite`, the name seen by Claude Code is the runner, not the individual tool, which makes per-tool allow rules coarser (inferred from ST; unverified in practice).
- **No tokens in chat:** OAuth keeps tokens out of chat (AUTH; configure-oauth-2-1). Claude Code redacts credential-like text in status output (CC-MCP "failure detail").
- **Prompt injection:** README "Security" and CC-MCP warn that Jira content read by the agent can carry injected instructions. The skill should treat issue text as data.

Not covered, or contradicted:
- **"Only edit your own items" is NOT supported by the docs.** The server enforces only the user's Jira permissions. If the user can edit someone else's issue, the MCP can. So the skill must enforce this itself: read the issue first, check `reporter`/`assignee` against `getJiraCurrentUser`, and refuse otherwise. (My inference; no source says it.)
- Atlassian's own examples create without a Jira-side dry-run; only `convertJiraIssueHierarchy` and `updateJiraScreen` have built-in preview/plan modes (ST).
- Docs mention the API-token path "for backend systems" (ADMIN, AUTH). That is the opposite of what a designer's skill should use.

## 6. Gotchas for epic/story + child tasks + external links

1. **Create the parent first, capture its key, then pass `parent`.** spec-to-backlog: "Epic must be created before any child tickets... Creating tickets first will result in orphaned tickets." Children use `parent="PROJ-123"` ([skill] spec-to-backlog Step 5-6).
2. **Hierarchy depends on the project.** Sub-tasks attach to a parent task, "not Epics directly" (Epic → Task → Subtask) ([skill] spec-to-backlog, "Subtasks vs Tasks"). Check types with `listJiraProjectIssueTypesMetadata` first; names like "Epic" vs "Initiative" vary (spec-to-backlog Step 2). To fix a wrong hierarchy later, use `convertJiraIssueHierarchy` (ST).
3. **Required/custom fields can fail creation.** Call `getJiraIssueTypeMetaWithFields` per issue type, ask the user for missing values, pass `priority` top-level and custom fields via `additional_fields` ([skill] spec-to-backlog, "Custom Required Fields"). Do this once per type, not per ticket.
4. **External links (Figma URL, GitHub markdown URL):** use `createJiraIssueRemoteIssueLink` (ST: "web link on a work item for a Confluence page or external URL"). Not through `createJiraIssueLink`, which links two Jira issues (ST). Inputs (URL, title) are **unverified**, because schemas are not in the docs; get them via `discover`. Fallback: put the URLs in the `description` as Markdown (Atlassian's skills put source links in the description: capture-tasks "Task Description Format").
5. **Whether `createJiraIssue` accepts remote links inline** (so one call does both): **unverified**.
6. **External-site policy:** orgs with Atlassian Guard may have an external-sites policy that blocks the MCP reading external sites (ADMIN, "How external site policies work"). It is about reading external content. Whether it affects writing Figma/GitHub URLs as links is **unverified**; it most likely does not.
7. **No bulk create tool listed.** Each issue is one `createJiraIssue` call (ST lists none). README says "Bulk create" is an example workflow, achieved by repeated calls. Partial failure mid-way is a risk. The skill should report created keys as it goes and be re-runnable (search for existing children before retrying) (my inference).
8. **Account IDs, not names, for assignee:** use `lookupJiraAccountId` (capture-tasks Step 4); handle 0 or 2+ matches by asking.
9. **v1 vs v2 naming:** old examples online use `createJiraIssue` with `issueTypeName` / `assignee_account_id` / `getVisibleJiraProjects`. These break on v2 (skills/README.md).
10. **Description format:** whether `description` takes Markdown or ADF is **unverified** (Atlassian's skills write Markdown-style bodies). `getContentFormatGuide` exists via `executeRead` (ST), but is documented as Confluence/whiteboard formatting guidance.
11. **Client side:** Claude Code may defer MCP tool loading; the first call can wait for the server to connect (CC-MCP "Tools from a server that is still connecting"). Large results over ~50,000 characters are saved to a file (CC-MCP, "MCP output limits"), so keep JQL `maxResults` small.

## Open questions the docs do not answer

- **Rate limits** for the MCP server or per-user Jira call quotas. The rate-limits URL 404'd. **Unverified.**
- **Exact input schemas** for `editJiraIssue`, `transitionJiraIssue`, `createJiraIssueLink`, `createJiraIssueRemoteIssueLink`, `searchJiraIssuesUsingJql`, `getJiraIssue`. ST only has one-line descriptions. They have to be read from `discover` output at runtime. I did not connect to the live server.
- Whether Claude Code's OAuth client is within the default "Atlassian-supported domains", or an admin must add a domain. **Unverified.**
- Whether `additional_fields` handles all custom field types, and any limit on custom fields count.
- Whether `description` takes Markdown or ADF, and how Markdown renders in Jira.
- Whether `createJiraIssue` can set a Figma/GitHub remote link in one call, or whether links need a second call.
- Any server-side "own items only" restriction. None found; the skill must enforce it.
- Which exact tool names Claude Code surfaces when `discover`/`executeWrite` is used, and so how granular `allowed-tools` rules can be. Using `?tools=all` would expose flat tools (ST) but this was not tested, and it loads many tool definitions.
- Pages not read in full: the `ST` page was fetched in three parts and Confluence write tools beyond `unarchive` were truncated (irrelevant to Jira). The https://support.atlassian.com/atlassian-ai-gateway/docs/configure-authentication-via-api-token/ and service-account pages were not read. The PERM page's tail (FAQ, other policy errors) was truncated.
- Some links in docs point to `/atlassian-rovo-mcp-server/docs/...` and redirect to `/atlassian-ai-gateway/docs/...`. The product name is in transition (Rovo MCP to Atlassian MCP), so URLs may move again.
